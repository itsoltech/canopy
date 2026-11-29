import type { AgentBusCall } from "@canopy/domain";
import type { ThreadRow } from "../store/rows.ts";
import { threadAgentToolPolicy } from "../store/thread-agent-role.ts";

export function roleToolRefusal(caller: ThreadRow, call: AgentBusCall): string | undefined {
  const policy = threadAgentToolPolicy(caller);

  if (policy?.hasTools || policy?.tools.length) return "This role's tool allowlist excludes platform tools.";

  if (!policy?.disallowedTools.length) return;

  if (
    call.tool === "spawn_thread" ||
    call.tool === "start_thread" ||
    call.tool === "send_message" ||
    ((call.tool === "schedule_wakeup" || call.tool === "schedule_recurring") &&
      call.args.thread_id &&
      call.args.thread_id !== caller.id)
  )
    return "This role's tool restrictions disable delegation.";

  return undefined;
}
