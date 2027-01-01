import { AGENT_TOOLS } from "./agent-tools-validation.ts";
import { workerToolReports, type WorkerToolScope } from "../store/agent-tool-reports.ts";
import { agentToolUpdate, agentToolVersionMatches } from "@canopy/domain/release/agent-tools";
import { Code, ConnectError } from "@connectrpc/connect";
import type { WorkerConnection } from "../worker-link/index.ts";
import type { AgentToolsOptions } from "./agent-tools.ts";
import { create, fromJson } from "@bufbuild/protobuf";
import {
  AgentTool,
  ui,
  AgentToolsReportSchema,
  type AgentToolsReport,
  type DeviceSharing,
  type RunAgentTool,
} from "@canopy/contracts";
import { Effect, Option, Schema } from "effect";
import { initialDeviceRevision, readDeviceSharing } from "../store/device-sharing.ts";

const enabledOf = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Boolean));

export interface AgentToolRow {
  id: string;
  enabled: Readonly<Record<string, boolean>>;
  report: AgentToolsReport | undefined;
  sharing: DeviceSharing;
  revision: string;
  desktopGrantRevision: string;
  browserGrantRevision: string;
  supported: boolean;
  lockedGrant: string | null;
  physicalInput: boolean;
  epoch: string | null;
  instance: string | null;
}

export function agentToolRows(userId: string, scope?: WorkerToolScope) {
  return Effect.gen(function* () {
    if (scope && "length" in scope && !scope.length) return new Map<string, AgentToolRow>();
    const workers = yield* workerToolReports(userId, initialDeviceRevision, scope);

    return new Map<string, AgentToolRow>(
      workers.map((worker) => {
        let report: AgentToolsReport | undefined;

        try {
          report = worker.tools
            ? fromJson(AgentToolsReportSchema, worker.tools, { ignoreUnknownFields: true })
            : undefined;
        } catch {
          // An unreadable stored report leaves this worker without reported tools.
          report = undefined;
        }

        const { id, revision, supported, epoch, instance } = worker;

        return [
          id,
          {
            id,
            revision,
            desktopGrantRevision: worker.desktopGrantRevision,
            browserGrantRevision: worker.browserGrantRevision,
            supported: Boolean(supported),
            lockedGrant: worker.locked_grant,
            physicalInput: Boolean(worker.physical_input),
            epoch,
            instance,
            report,
            sharing: readDeviceSharing(worker.policy),
            enabled: Option.getOrElse(enabledOf(worker.enabled), () => ({})),
          },
        ];
      }),
    );
  });
}

export function authorizeAgentTool(row: AgentToolRow, tool: AgentTool) {
  if (!row.enabled[String(tool)])
    throw new ConnectError("enable this automation tool on the worker first", Code.PermissionDenied);
  const info = row.report?.tools.find((item) => item.tool === tool);

  if (!info?.installed || !info.ready) throw new ConnectError("automation tool is not ready", Code.FailedPrecondition);

  return info;
}

export function lockedDesktopGrant(row: AgentToolRow, connection: WorkerConnection, instanceId: string) {
  authorizeAgentTool(row, AgentTool.DESKTOP);

  if (row.lockedGrant === null || row.instance !== instanceId || connection.registrationEpoch?.toString() !== row.epoch)
    throw new ConnectError("Reconnect this Mac to use Agent Desktop.", Code.FailedPrecondition);

  return row.lockedGrant;
}

export function authorizeOperation(
  row: AgentToolRow,
  operation: RunAgentTool,
  revision: string,
  connection: WorkerConnection,
  options: Pick<AgentToolsOptions, "link" | "instanceId">,
) {
  const tool = authorizeAgentTool(row, operation.tool);

  if ((operation.operation === "screenshot" || operation.desktopMcp?.name === "desktop_screenshot") && !tool.screenshot)
    throw new ConnectError("this tool does not support screenshots", Code.FailedPrecondition);

  if (!revision) return;

  if (
    operation.tool !== AgentTool.DESKTOP ||
    row.desktopGrantRevision !== revision ||
    row.instance !== options.instanceId ||
    row.epoch !== connection.registrationEpoch?.toString() ||
    !connection.isOpen ||
    options.link.connections.get(row.id) !== connection ||
    !pinnedAgentTool(tool)
  )
    throw new ConnectError("Desktop access changed. Request access again.", Code.PermissionDenied);
}

export const pinnedAgentTool = (info: AgentToolsReport["tools"][number] | undefined) =>
  Boolean(info && agentToolVersionMatches(info) && info.install?.state !== "running");

/** Read readiness and physical input from the same owner-scoped worker snapshot. */
export function turnToolAccess(row?: AgentToolRow) {
  const tools =
    row?.report?.tools.flatMap((tool) =>
      AGENT_TOOLS.has(tool.tool) &&
      row.enabled[String(tool.tool)] &&
      tool.installed &&
      (tool.tool === AgentTool.DEVICE ? pinnedAgentTool(tool) : tool.ready)
        ? [tool.tool]
        : [],
    ) ?? [];

  return { tools, physicalInput: tools.includes(AgentTool.DESKTOP) && row?.physicalInput === true };
}

export function agentToolView(
  row: AgentToolRow,
  tool: AgentToolsReport["tools"][number],
  online: boolean,
  supported: boolean,
  log: string[],
  latest?: ui.CliLatest,
) {
  const update = (tool.installed && !agentToolVersionMatches(tool)) || agentToolUpdate(tool, latest);
  const canInstall = tool.installable && (!tool.installed || !tool.ready || update);

  const blockedReason = !online
    ? "The worker is offline"
    : !supported
      ? "Update this worker to manage automation tools from Canopy"
      : tool.install?.state === "running"
        ? "Installing…"
        : "";

  return create(ui.WorkerAgentToolSchema, {
    tool,
    ...(tool.tool === AgentTool.DEVICE && {
      deviceSharing: row.sharing,
      sharingRevision: row.revision,
      remoteDeviceSupported: row.supported,
    }),
    ...(tool.tool === AgentTool.DESKTOP && {
      allowPhysicalInput: row.physicalInput,
      desktopGrantRevision: row.desktopGrantRevision,
    }),
    ...(tool.tool === AgentTool.DESKTOP && row.lockedGrant !== null && { allowLockedUse: Boolean(row.lockedGrant) }),
    latest,
    enabled: row.enabled[String(tool.tool)] === true,
    action: canInstall && !blockedReason ? (update ? "update" : "install") : "",
    blockedReason,
    log,
  });
}
