import type { AgentBusArgs } from "@canopy/domain";
import { qualifyId, splitId } from "@canopy/domain/computers";
import type { ThreadRow } from "../store/index.ts";
import type { Actor } from "./agents-context.ts";
import type { LinkedAgents } from "./agents.ts";
import { threadProjectArgs } from "./bot-delivery-origin.ts";

async function linkedThreadDelivery(
  host: LinkedAgents,
  caller: ThreadRow,
  node: string,
  target: string,
  targetKind: AgentBusArgs["send_message"]["target_kind"],
): Promise<"queue" | "steer"> {
  if (targetKind === "bot") return "queue";

  if (
    caller.remote_parent_kind === "thread" &&
    !caller.remote_parent_detached &&
    caller.remote_parent_ref === qualifyId(target, node)
  )
    return "steer";

  const children = await host.query(
    `SELECT call_id FROM computer_agent_calls WHERE owner_user_id=$1::uuid AND peer_node_id=$2
      AND direction='outgoing' AND actor_id=$3::uuid AND actor_kind='thread'
      AND target_id=$4::uuid AND target_kind='thread' AND parent_link AND NOT detached LIMIT 1`,
    [host.owner, node, caller.id, target],
  );

  return children.length ? "steer" : "queue";
}

export async function sendLinkedThreadMessage(
  host: LinkedAgents,
  node: string,
  actor: Actor,
  callId: string,
  caller: ThreadRow,
  args: AgentBusArgs["send_message"],
) {
  const target = splitId(args.thread_id).id;
  const kind = args.target_kind ?? "thread";

  return host.send(node, "send", actor, callId, {
    target,
    target_kind: kind,
    prompt: args.prompt,
    delivery: args.delivery ?? (await linkedThreadDelivery(host, caller, node, target, kind)),
    notify: args.notify ?? true,
    ...(kind === "bot" && (await threadProjectArgs(host, node, caller.project_id))),
  });
}
