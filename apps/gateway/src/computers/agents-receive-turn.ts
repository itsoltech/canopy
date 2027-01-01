import type { computerLink as link } from "@canopy/contracts";
import { qualifyId } from "@canopy/domain/computers";
import { fail, isJsonObject, START_INDEPENDENT_THREAD, type Arguments, type Reference } from "./agents-context.ts";
import { targetKind, requireAgentModules } from "./agents-module-access.ts";
import type { LinkedAgents } from "./agents.ts";
import { LINKED_BOT_DESKTOP } from "./capabilities.ts";

interface ReceivedTurn {
  target: string;
  turn: string;
  kind?: string;
  steerId?: string;
  placement?: Record<string, string>;
  desktop?: { workerId: string; revision: string; scratchId?: string };
}

export function incomingTurn(
  hostContext: LinkedAgents,
  node: string,
  call: link.LinkedAgentCall,
  args: Arguments,
  forwardedByBot: boolean,
) {
  // An older sender can still deliver work, but cannot distinguish a thread acting for a bot.
  const botOrigin =
    call.actorKind === "bot" ||
    forwardedByBot ||
    !hostContext.gateway.computers?.capabilities(node).includes(LINKED_BOT_DESKTOP);

  async function authorizeAndReplay() {
    await requireAgentModules(hostContext, call.actorKind, targetKind(call.operation, args), true);

    // Peer lock serializes acceptance with unlink; idempotency covers lost responses.
    const active = await hostContext.query(
      (d) => `SELECT node_id FROM computer_peers WHERE owner_user_id=$1 AND node_id=$2 ${d.lock}`,
      [hostContext.owner, node],
    );

    if (!active.length) return fail("That computer is no longer linked");

    const prior = (
      await hostContext.query<Pick<Reference, "actor_id" | "actor_kind" | "operation" | "result">>(
        "SELECT actor_id, actor_kind, operation, result FROM computer_agent_calls WHERE owner_user_id=$1 AND peer_node_id=$2 AND call_id=$3 AND direction='incoming'",
        [hostContext.owner, node, call.callId],
        { json: ["result"] },
      )
    )[0];

    if (
      prior &&
      (prior.actor_id !== call.actorId || prior.actor_kind !== call.actorKind || prior.operation !== call.operation)
    )
      return fail("This call ID already belongs to another request.");

    // The local worker grant revision stays at the thread home, including on replay.
    if (prior && isJsonObject(prior.result)) {
      const { desktop: _desktop, botOrigin: _origin, ...receipt } = prior.result;

      return receipt;
    }

    return prior?.result;
  }

  async function record({ target, turn, kind = "thread", steerId, placement, desktop }: ReceivedTurn) {
    if (!turn) return fail("Target did not accept the turn");

    if (kind === "thread" && call.operation !== START_INDEPENDENT_THREAD) {
      if (steerId)
        await hostContext.query("UPDATE turn_steers SET hops=$2,linked_call_id=$3,author_user_id=NULL WHERE id=$1", [
          steerId,
          call.hops,
          call.callId,
        ]);
      else await agentsLinkTurn(hostContext, turn, call.callId, call.hops, !!desktop?.scratchId);
    }

    const result = {
      thread_id: qualifyId(target, hostContext.gateway.computers!.hello().nodeId),
      turn_id: qualifyId(turn, hostContext.gateway.computers!.hello().nodeId),
      target_kind: kind,
      machine: hostContext.gateway.computers!.hello().name,
      ...placement,
    };

    await hostContext.query(
      `INSERT INTO computer_agent_calls(owner_user_id,peer_node_id,call_id,direction,actor_id,actor_kind,target_id,target_kind,target_turn_id,operation,result,hops,notify,parent_link)
          VALUES ($1,$2,$3,'incoming',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        hostContext.owner,
        node,
        call.callId,
        call.actorId,
        call.actorKind,
        target,
        kind,
        turn,
        call.operation,
        JSON.stringify({ ...result, desktop, botOrigin }),
        call.hops,
        args["notify"] !== false,
        call.operation === "spawn",
      ],
    );

    if (steerId)
      await hostContext.query(
        "UPDATE computer_agent_calls SET target_steer_id=$4 WHERE owner_user_id=$1 AND peer_node_id=$2 AND call_id=$3 AND direction='incoming'",
        [hostContext.owner, node, call.callId, steerId],
      );

    return result;
  }

  return { authorizeAndReplay, record };
}

export type IncomingTurn = ReturnType<typeof incomingTurn>;

async function agentsLinkTurn(
  hostContext: LinkedAgents,
  turn: string,
  call: string,
  hops: number,
  desktopTask: boolean,
): Promise<void> {
  await hostContext.query(
    (d) => {
      const marker = d.sqlite
        ? "json_set(input,'$.desktopTask',json('true'))"
        : "jsonb_set(input,'{desktopTask}','true'::jsonb)";

      return `UPDATE turns SET trigger='linked_agent',author_user_id=NULL,linked_call_id=$2,
        ${desktopTask ? "input=" + marker + "," : ""}hops=$3 WHERE id=$1`;
    },
    [turn, call, hops],
  );
}
