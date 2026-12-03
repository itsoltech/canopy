import { isSqlite, uuidSet } from "../store/storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { fromJson, type JsonValue } from "@bufbuild/protobuf";
import { CliToolsReportSchema, Provider, type CliTool, type CliToolsReport } from "@canopy/contracts";
import { harnessOf } from "@canopy/domain/harnesses";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { acpAssignments } from "../store/acp-instances.ts";

export interface WorkerRow {
  id: string;
  name: string;
  owned: boolean;
  report: CliToolsReport | undefined;
  running: Map<string, number>;
  acp: Record<string, boolean>;
  configVersion: bigint;
}

/** Reject ACP rows from another assignment or an earlier command with the same profile id. */
export function configuredTools(row: WorkerRow, report: CliToolsReport) {
  return report.tools.filter((t) =>
    t.provider === Provider.ACP
      ? row.owned &&
        report.configVersion > 0n &&
        report.configVersion === row.configVersion &&
        row.acp[t.toolId] === true
      : !t.toolId,
  );
}

export function runningTurns(row: WorkerRow, tool: CliTool) {
  if (tool.provider !== Provider.ACP) return row.running.get(harnessOf(tool.provider) ?? "") ?? 0;

  const ids = new Set([tool.toolId]);

  for (const peer of row.report?.tools ?? []) {
    if (peer.provider === Provider.ACP && tool.installResource && peer.installResource === tool.installResource)
      ids.add(peer.toolId);
  }

  let total = 0;

  for (const id of ids) total += row.running.get(`acp/${id}`) ?? 0;

  return total;
}

export function cliReportRows(userId: string, ids: readonly string[]) {
  return Effect.gen(function* () {
    const rows = new Map<string, WorkerRow>();

    if (ids.length === 0) return rows;
    const sql = yield* SqlClient.SqlClient;

    const workers = yield* sql<{
      id: string;
      name: string;
      owner_user_id: string | null;
      cli: JsonValue | null;
      acp: Record<string, boolean>;
      version: number | bigint | null;
    }>`SELECT w.id, w.name, w.owner_user_id, w.capabilities->'cliTools' AS cli, CAST(c.version AS TEXT) AS version,
      CASE WHEN w.owner_user_id=${userId} AND ${
        isSqlite(sql)
          ? sql`json_type(w.capabilities,'$.acpAgents')='true' AND json_type(w.capabilities,'$.acpCliUpdates')='true' AND json_type(c.config,'$.acp.enabled')='true'`
          : sql`w.capabilities @> '{"acpAgents":true,"acpCliUpdates":true}'::jsonb AND c.config->'acp'->>'enabled'='true'`
      } AND coalesce(c.config->'acp'->>'deviceLogin','') NOT IN ('DEVICE_LOGIN_NONE','2')
        THEN ${acpAssignments(sql)} ELSE '{}' END AS acp
      FROM workers w LEFT JOIN worker_configs c ON c.worker_id=w.id
      WHERE w.id IN (${uuidSet(sql, ids)}) AND w.archived_at IS NULL AND w.revoked_at IS NULL`.pipe(
      Effect.map(jsonRows(sql, "cli", "acp")),
    );

    for (const w of workers) {
      let report: CliToolsReport | undefined;

      try {
        report = w.cli ? fromJson(CliToolsReportSchema, w.cli, { ignoreUnknownFields: true }) : undefined;
      } catch {
        // An unreadable stored report leaves this worker without reported tools.
        report = undefined;
      }

      const row: WorkerRow = {
        id: w.id,
        name: w.name,
        owned: w.owner_user_id === userId,
        report,
        acp: w.acp,
        configVersion: BigInt(w.version ?? 0),
        running: new Map(),
      };

      if (report) report.tools = configuredTools(row, report);
      rows.set(w.id, row);
    }

    const turns = yield* sql<{ worker_id: string; target: string; n: number }>`
      SELECT t.worker_id, CASE WHEN t.provider='acp' THEN 'acp/' || t.provider_profile_id ELSE t.provider END AS target,
        CAST(count(*) AS INT) AS n FROM turns u JOIN threads t ON t.id=u.thread_id
      WHERE u.status='running' AND t.worker_id IN (${uuidSet(sql, ids)}) GROUP BY t.worker_id,2`;

    for (const turn of turns) rows.get(turn.worker_id)?.running.set(turn.target, turn.n);

    return rows;
  });
}
