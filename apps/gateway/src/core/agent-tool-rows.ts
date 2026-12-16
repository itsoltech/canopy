import { AGENT_TOOLS } from "./agent-tools-validation.ts";
import { workerToolReports } from "../store/agent-tool-reports.ts";
import { agentToolUpdate, agentToolVersionMatches } from "@canopy/domain/release/agent-tools";
import { create, fromJson } from "@bufbuild/protobuf";
import { AgentTool, ui, AgentToolsReportSchema, type AgentToolsReport, type DeviceSharing } from "@canopy/contracts";
import { Effect, Option, Schema } from "effect";
import { initialDeviceRevision, readDeviceSharing } from "../store/device-sharing.ts";

const enabledOf = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Boolean));

export interface AgentToolRow {
  id: string;
  enabled: Readonly<Record<string, boolean>>;
  report: AgentToolsReport | undefined;
  sharing: DeviceSharing;
  revision: string;
  supported: boolean;
  lockedGrant: string | null;
  physicalInput: boolean;
  epoch: string | null;
  instance: string | null;
}

export function agentToolRows(userId: string, ids?: readonly string[]) {
  return Effect.gen(function* () {
    if (ids?.length === 0) return new Map<string, AgentToolRow>();
    const workers = yield* workerToolReports(userId, initialDeviceRevision, ids);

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

export const deviceAvailable = (info: AgentToolsReport["tools"][number] | undefined) =>
  Boolean(info && agentToolVersionMatches(info) && info.install?.state !== "running");

/** Read readiness and physical input from the same owner-scoped worker snapshot. */
export function turnToolAccess(row?: AgentToolRow) {
  const tools =
    row?.report?.tools.flatMap((tool) =>
      AGENT_TOOLS.has(tool.tool) &&
      row.enabled[String(tool.tool)] &&
      tool.installed &&
      (tool.tool === AgentTool.DEVICE ? deviceAvailable(tool) : tool.ready)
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
    ...(tool.tool === AgentTool.DESKTOP && { allowPhysicalInput: row.physicalInput }),
    ...(tool.tool === AgentTool.DESKTOP && row.lockedGrant !== null && { allowLockedUse: Boolean(row.lockedGrant) }),
    latest,
    enabled: row.enabled[String(tool.tool)] === true,
    action: canInstall && !blockedReason ? (update ? "update" : "install") : "",
    blockedReason,
    log,
  });
}
