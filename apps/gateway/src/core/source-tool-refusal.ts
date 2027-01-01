import { AGENT_BUS_TOOLS, type AgentBusCall } from "@canopy/domain";
import type { ThreadRow, TurnRow } from "../store/rows.ts";
import { threadAgentToolPolicy } from "../store/thread-agent-role.ts";
import { isAdvisorReportOnly } from "../store/advisor-tool-policy.ts";

export function sourceToolRefusal(
  caller: ThreadRow,
  turn: TurnRow | undefined,
  call: AgentBusCall,
): string | undefined {
  if (isAdvisorReportOnly(turn) && AGENT_BUS_TOOLS[call.tool].mutates)
    return "This advisor review follow-up can only report findings. Choose a read-only tool.";

  // A desktop task returns its final answer through its original watch. Do not let the
  // delegated agent discover other projects, launch work or route data through another thread.
  if (turn?.input.desktopTask && call.tool !== "update_tasks")
    return "This desktop task can only use Agent Desktop. Return the result or blocker in your final answer.";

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
