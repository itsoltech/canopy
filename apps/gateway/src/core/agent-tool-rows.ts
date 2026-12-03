import { jsonRows } from "../sql-values.ts";
import { uuidSet } from "../store/storage-sql.ts";
import { fromJson, type JsonValue } from "@bufbuild/protobuf";
import { AgentToolsReportSchema, type AgentToolsReport, type DeviceSharing } from "@canopy/contracts";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { initialDeviceRevision, readDeviceSharing } from "./device-sharing-store.ts";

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
    const sql = yield* SqlClient.SqlClient;

    const workers = yield* sql<{
      id: string;
      tools: JsonValue | null;
      enabled: JsonValue | null;
      policy: JsonValue | null;
      revision: string;
      supported: boolean;
      epoch: string | null;
      instance: string | null;
    }>`
          SELECT w.id, w.capabilities->'agentTools' AS tools, w.capabilities->'agentToolsEnabled' AS enabled,
            w.capabilities->'deviceSharing' AS policy, COALESCE(w.capabilities->>'deviceGrantRevision', ${initialDeviceRevision}) AS revision,
            (CAST(w.capabilities->'remoteDevice' AS TEXT)='true') IS TRUE AS supported, CAST(c.epoch AS TEXT) AS epoch, c.instance_id AS instance
          FROM workers w LEFT JOIN worker_connections c ON c.worker_id=w.id
          WHERE w.owner_user_id = ${userId} AND w.archived_at IS NULL AND w.revoked_at IS NULL
          ${ids ? sql`AND w.id IN (${uuidSet(sql, ids)})` : sql``}`.pipe(
      Effect.map(jsonRows(sql, "tools", "enabled", "policy")),
    );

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
