import type { Command, ThreadSpec } from "@canopy/contracts";
import type { ThreadRow } from "../store/rows.ts";
import type { ToolSpec } from "../bots/types.ts";

export const roomDelegationTool: ToolSpec = {
  source: "platform",
  name: "delegate_room_thread",
  description:
    "Start one read-only thread for the owner's original question in the workspace they selected. The group receives its execution status. The owner can inspect and share findings from the thread.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  readOnly: false,
};

export function restrictRoomWorkspaceTools(
  kind: Extract<Command["kind"], { case: "createThread" | "startTurn" }>,
  spec: ThreadSpec,
  thread: ThreadRow,
) {
  const roomAssignment =
    kind.case === "startTurn"
      ? Boolean(kind.value.input?.authorAgentId)
      : thread.memory_audience?.startsWith("room:") && thread.creation_request_id?.startsWith("room:");

  if (roomAssignment) {
    // The owner shared this checkout for one read-only inspection. Other project integrations have their own audiences.
    spec.enableAgentBus = false;
    spec.enableMemory = false;
    spec.enableWorktreeSwitch = false;
    spec.enablePluginProposal = false;
    spec.nativeSubagents = false;
    spec.nativeScheduling = false;
    spec.localMcpTools = [];
    spec.remoteDesktopTools = false;
    spec.remoteDesktopMcp = false;
    spec.remoteDeviceTools = false;
    spec.connectorTools = [];
    spec.projectSecretsConfigured = false;
    delete spec.advisor;
    delete spec.agentToolDefaults;

    return true;
  }

  return false;
}
