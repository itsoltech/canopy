import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { browserAutomation } from "@canopy/domain";
import { parseObject } from "@canopy/domain/json";
import {
  AgentTool,
  AgentToolCallSchema,
  type AgentToolCall,
  type AgentToolResult,
  type ThreadSpec,
} from "@canopy/contracts";
import { createLocalAutomationMcp, type McpToolsListed } from "../agent-tools-mcp/index.ts";
import { routedDesktopMcp } from "../agent-tools-mcp/remote-desktop.ts";
import { routedDeviceMcp } from "../agent-tools-mcp/remote-device.ts";
import { toolEnvironment, type ToolEnv } from "../agent-tools/paths.ts";
import type { LocalAgentToolMcpServer } from "../agent-tools/index.ts";
import { ElevatedInput, REQUEST_INPUT } from "../agent-tools-mcp/elevated-input.ts";
import { BACKGROUND, backgroundBinding, type BackgroundGrant } from "../agent-tools-mcp/desktop-background.ts";
import { loginLeaser } from "./login-lease.ts";

export interface AutomationMcpOptions {
  /** Optional isolated environment for local automation subprocesses. */
  automationEnv?: ToolEnv;
  localMcpServers?(
    tools: readonly AgentTool[],
    threadId: string,
    defaults?: ThreadSpec["agentToolDefaults"],
  ): readonly LocalAgentToolMcpServer[];
  /** An admitted automation call receives its live connection's one-way completion reporter. */
  callTool(
    call: AgentToolCall,
    signal?: AbortSignal,
    admitted?: (finish: () => void, live?: () => boolean) => void,
    shellCurrent?: () => boolean,
  ): Promise<AgentToolResult>;
}

const toolIds = new Map([
  ["agent_browser", AgentTool.BROWSER],
  ["agent_desktop", AgentTool.DESKTOP],
  ["agent_device", AgentTool.DEVICE],
]);

function automationServers(options: AutomationMcpOptions, spec: ThreadSpec) {
  const local = spec.remoteDeviceTools
    ? spec.localMcpTools.filter((tool) => tool !== AgentTool.DEVICE)
    : spec.localMcpTools;

  const servers =
    spec.remoteDeviceTools && !local.length
      ? []
      : (options.localMcpServers?.(local, spec.threadId, spec.agentToolDefaults) ?? []);

  if (
    spec.browserOnly &&
    (spec.remoteDesktopTools ||
      spec.remoteDeviceTools ||
      servers.length !== 1 ||
      servers[0]?.name !== "agent_browser" ||
      servers[0].scope?.tool !== AgentTool.BROWSER ||
      servers[0].scope.session !== spec.threadId)
  )
    throw new Error("Canopy Browser is unavailable for this session.");

  return servers;
}

/** One authenticated bridge per harness session. The subprocess never inherits provider credentials. */
export function automationMcp(
  options: AutomationMcpOptions,
  spec: ThreadSpec,
  turnId: () => string,
  toolsListed?: McpToolsListed,
) {
  const servers = automationServers(options, spec);

  if (!servers.length && !spec.remoteDeviceTools && !spec.remoteDesktopTools) return undefined;

  const openInput = servers.find(
    (server) => server.name === "agent_desktop" && server.scope?.tool === AgentTool.DESKTOP,
  )?.openInput;

  async function admit(
    name: string,
    toolName: string,
    argsJson: string,
    signal: AbortSignal,
    callId: string,
    elevationId?: string,
  ) {
    const tool = toolIds.get(name);
    const turn = turnId();

    if (!tool || !turn) throw new Error("Automation requires an active turn");

    if (
      spec.browserOnly &&
      (tool !== AgentTool.BROWSER || !browserAutomation(spec.threadId, toolName, parseObject(argsJson)))
    )
      throw new Error("This operation is unavailable in a browser-only session.");
    // The gateway lets a login lease refer to this admission by its call ID.
    let live: (() => boolean) | undefined;
    let finish: (() => void) | undefined;

    const result = await options.callTool(
      create(AgentToolCallSchema, {
        callId,
        threadId: spec.threadId,
        turnId: turn,
        itemId: callId,
        toolName: "authorize_local_automation",
        argumentsJson: JSON.stringify({ tool, name: toolName, arguments: argsJson, elevationId }),
        expiresAt: timestampFromDate(new Date(Date.now() + 300_000)),
      }),
      signal,
      (complete, current) => {
        live = current;
        finish = complete;
      },
    );

    if (result.isError) throw new Error(result.content || "Automation access denied");

    if (turnId() !== turn) {
      finish?.();
      throw new Error("Automation turn ended during authorization");
    }

    return {
      id: callId,
      finish: () => finish?.(),
      live: () => turnId() === turn && !!live?.(),
      content: result.content,
      browserMaskKey: result.browserMaskKey,
    };
  }

  const admissions = new Map<
    string,
    | { desktopLive: () => boolean }
    | { background: BackgroundGrant }
    | { browserLive: () => boolean; browserMaskKey: Uint8Array | undefined }
  >();

  return createLocalAutomationMcp({
    servers,
    ...(spec.remoteDesktopTools && { routedDesktop: routedDesktopMcp(options.callTool, spec, turnId) }),
    ...(spec.remoteDeviceTools && { routedDevice: routedDeviceMcp(options.callTool, spec, turnId) }),
    ...(toolsListed && { toolsListed }),
    env: servers.length ? toolEnvironment(options.automationEnv ?? process.env) : {},
    context: (authorization) => ({
      leaseLogin: loginLeaser(options.callTool, spec.threadId, turnId, authorization, spec.browserOnly),
      ...admissions.get(authorization),
    }),
    authorize: async (...args) => {
      const binding =
        args[0] === "agent_desktop" && args[1] === BACKGROUND
          ? backgroundBinding.parse(parseObject(args[2]))
          : undefined;

      const grant = await admit(...args);

      if (args[0] === "agent_browser")
        admissions.set(grant.id, { browserLive: grant.live, browserMaskKey: grant.browserMaskKey });
      else if (binding) {
        // Older gateways can approve background actions without checking the Mac's locked-use grant.
        const expected = binding.locked ? "desktop-background-locked-approved-v1" : "desktop-background-approved-v1";

        if (grant.content !== expected || !grant.live()) {
          grant.finish();
          throw new Error("Missing background desktop approval");
        }

        admissions.set(grant.id, { background: { ...binding, live: grant.live } });
      } else if (args[0] === "agent_desktop" && spec.agentToolDefaults?.desktop?.allowPhysicalInput)
        admissions.set(grant.id, { desktopLive: grant.live });
      else return grant.finish;

      return () => {
        admissions.delete(grant.id);
        grant.finish();
      };
    },
    elevatedInput: openInput
      ? new ElevatedInput(openInput, turnId, async (call, signal, elevationId) => {
          const grant = await admit(
            "agent_desktop",
            call.name,
            JSON.stringify(call.arguments),
            signal,
            Bun.randomUUIDv7(),
            elevationId,
          );

          // Require a gateway that binds elevated input to this window.
          if (call.name === REQUEST_INPUT && grant.content !== "desktop-elevation-approved-v1") {
            grant.finish();
            throw new Error("Gateway does not support Windows input approval");
          }

          return grant;
        })
      : undefined,
  });
}

/** Defaults changes refresh the private bridge without resetting native sessions. */
export const automationMcpKey = (spec: ThreadSpec): string =>
  JSON.stringify([
    spec.localMcpTools,
    spec.agentToolDefaults,
    spec.remoteDeviceTools,
    spec.remoteDesktopTools,
    spec.remoteDesktopMcp,
  ]);
