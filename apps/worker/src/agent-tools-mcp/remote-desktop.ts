import type { AgentToolCall, AgentToolResult, ThreadSpec } from "@canopy/contracts";
import { isString } from "@canopy/domain/json";
import { desktopFields, legacyDesktopFields, useDesktopDescription } from "@canopy/domain/remote-desktop-guidance";
import { routedAutomation } from "./remote-device.ts";
import { HTTP_TIMEOUT_MS } from "./protocol.ts";

export function routedDesktopMcp(
  callTool: (call: AgentToolCall, signal: AbortSignal) => Promise<AgentToolResult>,
  spec: ThreadSpec,
  currentTurn: () => string,
) {
  const fields = spec.remoteDesktopMcp ? desktopFields : legacyDesktopFields;

  return routedAutomation(callTool, spec, currentTurn, {
    route: "route_agent_desktop",
    label: "Remote desktop",
    tools: [
      {
        name: "list_desktops",
        description:
          "List other computers with Agent Desktop available to this thread. When the owner names another computer or an existing browser session, check here first. Use use_desktop directly in this turn. No separate thread, workspace or model is needed on that computer.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
      },
      {
        name: "use_desktop",
        description: useDesktopDescription("list_desktops", spec.remoteDesktopMcp),
        inputSchema: {
          type: "object",
          properties: fields,
          required: ["worker_id", "operation"],
          additionalProperties: false,
        },
      },
    ],
    timeout: () => HTTP_TIMEOUT_MS,
    validate(name, args) {
      if (name === "list_desktops" && !Object.keys(args).length) return;

      if (
        name !== "use_desktop" ||
        !isString(args["operation"]) ||
        !fields.operation.enum.includes(args["operation"]) ||
        Object.keys(args).some((key) => !Object.hasOwn(fields, key))
      )
        throw new Error("Choose list_desktops or use_desktop with the documented fields.");
    },
  });
}
