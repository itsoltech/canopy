import type { computerLink } from "@canopy/contracts";
import { watchReturnsAllowed } from "../bots/watch-return-access.ts";
import { Predicate } from "effect";
import { nodeRef, qualifyId } from "@canopy/domain/computers";
import { SqlClient } from "effect/sql";
import { ConfigIds } from "../api/routed-config.ts";
import { BOT_PROJECT_UNAVAILABLE, projectInBotScope, readBotProjectIds } from "../bots/project-scope.ts";
import { BotStore } from "../bots/store.ts";
import { originOf, type RoutineOrigin } from "../bots/routines.ts";
import type { BotTurn } from "../bots/types.ts";
import { fail, isJsonObject, uuid, type Arguments, type Reference } from "./agents-context.ts";
import type { LinkedAgents } from "./agents.ts";
import { desktopReportAllowed } from "./bot-desktop.ts";

/** A source home supplies the project's real ID and, on a config-sharing link, its global ID. */
export async function threadProjectArgs(
  host: LinkedAgents,
  node: string,
  projectId: string | null,
): Promise<Arguments> {
  if (!projectId) return {};
  const projects = await (await ConfigIds.for(host.gateway, node)).projects();

  return {
    project_id: projectId,
    ...(projects.local.has(projectId) && { shared_project_id: projects.toGlobal(projectId) }),
  };
}

/** The caller has verified the peer and delegation and holds the admission transaction. */
export async function linkedThreadInBotScope(host: LinkedAgents, node: string, botId: string, args: Arguments) {
  const scope = await host.scope.run(SqlClient.SqlClient.use((sql) => readBotProjectIds(sql, host.owner, botId, true)));

  if (!scope) return true;
  const id = args["project_id"];

  if (!Predicate.isString(id) || !uuid(id)) return false;
  const shared = args["shared_project_id"];

  if (Predicate.isString(shared) && uuid(shared)) {
    const projects = await (await ConfigIds.for(host.gateway, node)).projects();
    const local = projects.toLocal(shared);

    if (projects.local.has(local) && projects.toGlobal(local) === projects.canonical(shared))
      return projectInBotScope(scope, local);
  }

  return projectInBotScope(scope, qualifyId(id, node));
}

/** Local persisted tool calls identify where remote reports belong; peers never choose a conversation. */
async function botDeliveryOrigin(host: LinkedAgents, ref: Reference): Promise<RoutineOrigin | undefined> {
  const source = (
    await host.query<BotTurn>(
      `SELECT t.* FROM bot_tool_calls c JOIN bot_turns t ON t.id=c.turn_id JOIN bots b ON b.id=t.bot_id
     WHERE c.id=$1 AND t.bot_id=$2 AND b.owner_user_id=$3`,
      [ref.call_id, ref.actor_id, host.owner],
      { json: ["checkpoint", "handoff_configuration"], flags: ["reaction_input"], dates: ["handoff_deadline"] },
    )
  )[0];

  if (source) {
    if (!(await host.scope.run(BotStore.use((s) => s.originEnabled(source))))) return undefined;

    return originOf(source);
  }

  return ref.source_routine_id ? { routineId: ref.source_routine_id, routineTitle: ref.source_routine_title } : {};
}

export async function deliverLinkedBotReport(
  host: LinkedAgents,
  node: string,
  call: computerLink.LinkedAgentCall,
  ref: Reference,
  input: { args: Arguments; text: string; key: string; displayText: string | undefined },
) {
  if (ref.target_kind === "thread") {
    // The local scratch binding cannot be replaced with a different, shared project on the return trip.
    const scratch = isJsonObject(ref.result) ? ref.result["desktopScratch"] : undefined;

    if (scratch !== undefined && scratch !== input.args["project_id"]) return { delivered: false };
    const project = scratch === undefined ? input.args : { project_id: scratch };
    const authorized = await linkedThreadInBotScope(host, node, ref.actor_id, project);

    if (!authorized && !(await desktopReportAllowed(host, node, call, input.args))) return { delivered: false };

    if (!(await host.scope.run(SqlClient.SqlClient.use((sql) => watchReturnsAllowed(sql, [ref.call_id])))))
      return { delivered: false };
  }

  const origin = await botDeliveryOrigin(host, ref);

  if (!origin) return { delivered: false };
  const botReport = ref.target_kind === "bot" && call.operation === "report";

  const turn = await host.scope.run(
    BotStore.use((s) =>
      s.submitInput(host.owner, ref.actor_id, input.text, input.key, {
        hops: call.hops,
        sender: ref.target_id ? qualifyId(ref.target_id, node) : "system",
        ...(ref.target_kind === "bot" && { exchangeId: call.callId }),
        ...origin,
        event: true,
        ...(input.displayText && { displayText: input.displayText }),
      }),
    ),
  );

  // Routine callbacks have no input bubble. Bind a newly enqueued report to the authenticated
  // peer and its outgoing request in this admission transaction, including on an early callback.
  if (botReport && turn.created && ref.target_id)
    await host.query(
      `INSERT INTO computer_agent_calls(owner_user_id,peer_node_id,call_id,direction,actor_id,actor_kind,
         target_id,target_kind,target_turn_id,operation,hops,notify,report_status)
       VALUES ($1,$2,$3,'incoming',$4,'bot',$5,'bot',$6,'report',$7,false,'delivered')
       ON CONFLICT(owner_user_id,peer_node_id,call_id,direction) DO NOTHING`,
      [host.owner, node, call.callId, ref.target_id, ref.actor_id, turn.id, call.hops],
    );

  return { delivered: true };
}

export async function enqueueLinkedBotInput(
  host: LinkedAgents,
  node: string,
  call: computerLink.LinkedAgentCall,
  args: Arguments,
  target: string,
  prompt: string,
) {
  if (call.actorKind === "thread" && !(await linkedThreadInBotScope(host, node, target, args)))
    return fail(BOT_PROJECT_UNAVAILABLE);

  const sender = qualifyId(call.actorId, node);

  const turn = await host.scope.run(
    BotStore.use((s) =>
      s.submitInput(host.owner, target, prompt, `linked:${nodeRef(node)}:${call.callId}`, {
        hops: call.hops,
        sender,
        exchangeId: call.callId,
        event: true,
      }),
    ),
  );

  if (!turn.created) return fail("This linked call conflicts with an existing bot turn");
  await host.query("UPDATE bot_turns SET remote_recipient_ref=$2 WHERE id=$1", [turn.id, sender]);

  return turn.id;
}
