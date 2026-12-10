import { workerToolReports } from "../store/agent-tool-reports.ts";
import { fromJson } from "@bufbuild/protobuf";
import { AgentToolsReportSchema, type AgentToolsReport, type DeviceSharing } from "@canopy/contracts";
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
