import { DEVICE_INVENTORY_PROBE_MS } from "@canopy/domain/device-inventory";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import {
  AgentTool,
  type DeviceInventory,
  type AgentToolInstallStatus,
  type AgentToolProgressSchema,
  AgentToolsReportSchema,
} from "@canopy/contracts";
import type { LocalAutomationServer } from "../agent-tools-mcp/stdio.ts";
import type { ProjectLoginStore } from "./browser-login-sessions.ts";
import type { DesktopPresentation } from "./desktop-cursor.ts";
import type { MacSessionReader } from "./mac-session.ts";
import type { AgentToolProbe } from "./probe.ts";
import type { ToolEnv } from "./paths.ts";

export type ReportInit = MessageInitShape<typeof AgentToolsReportSchema>;

/** Native discovery can finish after the tool status has already gone over the link. */
export async function withDeviceInventory(report: ReportInit, read: (signal: AbortSignal) => Promise<DeviceInventory>) {
  const status = create(AgentToolsReportSchema, report);
  const tools = status.tools;
  const device = tools.find((item) => item.tool === AgentTool.DEVICE);

  if (
    !device?.installed ||
    !device.activeVersion ||
    device.version !== device.activeVersion ||
    device.install?.state === "running"
  )
    return;
  const inventory = await read(AbortSignal.timeout(DEVICE_INVENTORY_PROBE_MS + 5_000));

  return { ...status, tools: tools.map((item) => (item === device ? { ...item, deviceInventory: inventory } : item)) };
}

type ProgressInit = MessageInitShape<typeof AgentToolProgressSchema>;

export class AgentToolRefused extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface AgentToolsOptions {
  readonly dataDir: string;
  readonly probe?: AgentToolProbe;
  readonly env?: ToolEnv;
  readonly desktopPointer?: DesktopPresentation;
  /** The Mac session state; defaults to the native reader on macOS. */
  readonly macSessionReader?: MacSessionReader;
  readManualSecret?(threadId: string, requestId: string): string | undefined;
  /** Project logins leased to a thread's turn for Agent Browser, held only in worker memory. */
  projectLogins?(): ProjectLoginStore;
  send(report: ReportInit): void | Promise<void>;
  progress(progress: ProgressInit): void | Promise<void>;
}

export type LocalAgentToolMcpServer = LocalAutomationServer;

export const localMcpName = (tool: AgentTool): string => `agent_${AgentTool[tool].toLowerCase()}`;

/** Link/report sinks may disappear during reconnect; keep install outcomes available for the next report. */
export async function deliver(send: () => void | Promise<void>): Promise<void> {
  try {
    await send();
  } catch {
    // The next probe publishes the retained status after the worker reconnects.
  }
}

export function agentProbeOptions(options: AgentToolsOptions): AgentToolProbe {
  return {
    ...options.probe,
    dataDir: options.dataDir,
    env: options.env ?? options.probe?.env ?? process.env,
  };
}

export function availableAgentTools(
  report: ReportInit | undefined,
  status: ReadonlyMap<AgentTool, AgentToolInstallStatus>,
) {
  return new Map(
    (report?.tools ?? []).flatMap((tool) =>
      tool.installed &&
      (tool.ready || (tool.tool === AgentTool.DEVICE && tool.activeVersion && tool.version === tool.activeVersion)) &&
      tool.path &&
      status.get(tool.tool ?? AgentTool.UNSPECIFIED)?.state !== "running"
        ? [[tool.tool, tool.path]]
        : [],
    ),
  );
}
