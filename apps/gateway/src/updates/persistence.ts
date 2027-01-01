import { waitingWorkerCommand } from "../store/worker-update-interrupt.ts";
import { runDatabase } from "../database-runner.ts";
import { jsonRows } from "../sql-values.ts";
import { databaseNow, isSqlite } from "../store/storage-sql.ts";
import { fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { update } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { CoreRuntime } from "../core/core.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";

export interface WorkerUpdateRow {
  id: string;
  name: string;
  version: string;
  os: string;
  arch: string;
  /** Reported the desktop_bundled capability: the desktop app's own local-mode worker. */
  bundled?: boolean;
  status: {
    installKind?: string;
    minWorkerLinkProtocol?: number;
    workerLinkProtocol?: number;
    state?: string;
    reason?: string;
    targetVersion?: string;
    downloadProgress?: number;
  };
  command?: update.UpdateCommand;
  waitingCommandId?: string;
}

/** Uses existing JSONB fields. No schema migration or collision with 0046_mobile_devices. */
export class UpdatePersistence {
  constructor(
    readonly runtime: CoreRuntime,
    readonly userId: string,
  ) {}
  async admin(): Promise<boolean> {
    const userId = this.userId;

    return runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rows = yield* sql<{ role: string }>`SELECT role FROM users WHERE id = ${userId}`;

        return rows[0]?.role === "admin";
      }).pipe(queryFamily("updates.store"), queryRpc),
    );
  }
  async channel(): Promise<string | undefined> {
    const userId = this.userId;

    return runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const rows = yield* sql<{
          channel: string | null;
        }>`SELECT settings->>'updateChannel' AS channel FROM user_settings WHERE user_id = ${userId}`;

        return rows[0]?.channel ?? undefined;
      }).pipe(queryFamily("updates.store"), queryRpc),
    );
  }
  async setChannel(channel: string): Promise<void> {
    const userId = this.userId;
    await runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO user_settings (user_id, settings, version) VALUES (${userId}, ${JSON.stringify({ updateChannel: channel })}, 1)
        ON CONFLICT (user_id) DO UPDATE SET settings = ${isSqlite(sql) ? sql`json_set(user_settings.settings,'$.updateChannel',excluded.settings->>'updateChannel')` : sql`user_settings.settings || EXCLUDED.settings`}, version = user_settings.version + 1, updated_at = ${databaseNow(sql)}`;
      }).pipe(queryFamily("updates.store"), queryRpc),
    );
  }
  async workers(includeCommands = true): Promise<WorkerUpdateRow[]> {
    const userId = this.userId;

    return runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const rows = yield* sql<{
          id: string;
          name: string;
          version: string;
          os: string;
          arch: string;
          waiting_command: string | null;
          capabilities: { update?: WorkerUpdateRow["status"]; updateCommand?: JsonValue; desktopBundled?: boolean };
        }>`
        SELECT id, name, version, os, arch, ${waitingWorkerCommand(sql, userId)} AS waiting_command,
          ${isSqlite(sql) ? sql`json_object` : sql`jsonb_build_object`}('update',capabilities->'update','desktopBundled',capabilities->'desktopBundled',
            'updateCommand',CASE WHEN ${includeCommands} THEN capabilities->'updateCommand' END) AS capabilities
          FROM workers WHERE archived_at IS NULL AND revoked_at IS NULL
          AND (owner_user_id = ${userId} OR owner_user_id IS NULL) ORDER BY name`.pipe(
          Effect.map(jsonRows(sql, "capabilities")),
        );

        return rows.map((r) => ({
          id: r.id,
          name: r.name,
          version: r.version,
          os: r.os,
          arch: r.arch,
          bundled: r.capabilities.desktopBundled === true,
          ...(r.waiting_command && { waitingCommandId: r.waiting_command }),
          status: r.capabilities.update ?? {},
          ...(r.capabilities.updateCommand && {
            command: fromJson(update.UpdateCommandSchema, r.capabilities.updateCommand),
          }),
        }));
      }).pipe(queryFamily("updates.store"), queryRpc),
    );
  }
  async hello(workerId: string, hello: update.CheckRequest): Promise<void> {
    const status = {
      installKind: hello.installKind,
      minWorkerLinkProtocol: hello.minWorkerLinkProtocol,
      workerLinkProtocol: hello.workerLinkProtocol,
    };

    await runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE workers SET version = ${hello.version}, os = ${hello.os}, arch = ${hello.arch},
        capabilities = ${
          isSqlite(sql)
            ? sql`json_set(capabilities,'$.update',json_patch(coalesce(capabilities->'update','{}'),${JSON.stringify(status)}))`
            : sql`jsonb_set(capabilities, '{update}', coalesce(capabilities->'update', '{}'::jsonb) || ${JSON.stringify(status)}::jsonb)`
        }, last_seen_at = ${databaseNow(sql)}
        WHERE id = ${workerId} AND revoked_at IS NULL AND archived_at IS NULL`;
      }).pipe(queryFamily("updates.store"), queryRpc),
    );
  }
  async saveCommand(workerId: string, command: update.UpdateCommand): Promise<void> {
    const userId = this.userId;
    await runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const nextCommand = JSON.stringify(toJson(update.UpdateCommandSchema, command));
        const nextStatus = JSON.stringify({ state: "queued", reason: "", targetVersion: command.version });

        const capabilities = isSqlite(sql)
          ? sql`json_set(capabilities,'$.updateCommand',json(${nextCommand}),'$.update',
              json_patch(json_remove(coalesce(capabilities->'update','{}'),'$.downloadProgress'),${nextStatus}))`
          : sql`jsonb_set(jsonb_set(capabilities,'{updateCommand}',${nextCommand}::jsonb),'{update}',
              (coalesce(capabilities->'update','{}'::jsonb)-'downloadProgress') || ${nextStatus}::jsonb)`;

        yield* sql`UPDATE workers SET capabilities = ${capabilities}
        WHERE id = ${workerId} AND revoked_at IS NULL AND archived_at IS NULL AND (owner_user_id = ${userId} OR owner_user_id IS NULL)`;
        yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id, details)
        VALUES (${Bun.randomUUIDv7()}, ${userId}, 'worker.update', 'worker', ${workerId}, ${JSON.stringify({ version: command.version, force: command.force, allowDowngrade: command.allowDowngrade })})`;
      }).pipe(queryFamily("updates.store"), queryRpc),
    );
  }
  async report(workerId: string, report: update.ReportRequest): Promise<void> {
    const progress =
      report.state === "downloading" && /^(?:100|[1-9]?[0-9])%$/.test(report.reason)
        ? Number.parseInt(report.reason, 10)
        : undefined;

    const status = JSON.stringify(
      progress === undefined
        ? { state: report.state, reason: report.reason, targetVersion: report.version }
        : { downloadProgress: progress },
    );

    await runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE workers SET capabilities = ${
          isSqlite(sql)
            ? sql`json_set(capabilities,'$.update',
          json_patch(json_remove(coalesce(capabilities->'update','{}'),'$.downloadProgress'),${status}))`
            : sql`jsonb_set(capabilities, '{update}', (coalesce(capabilities->'update', '{}'::jsonb) - 'downloadProgress') || ${status}::jsonb)`
        }
        WHERE id = ${workerId} AND revoked_at IS NULL AND archived_at IS NULL AND capabilities->'updateCommand'->>'id' = ${report.commandId}
        AND (capabilities->'update'->>'interruptedCommandId' IS DISTINCT FROM ${report.commandId}
          OR (capabilities->'update'->>'state' NOT IN ('failed','managed_externally','succeeded')
            AND capabilities->'updateCommand'->>'version'=${report.version}))
        AND (${report.state} <> 'waiting_idle' OR capabilities->'update'->>'state' IN ('queued', 'preparing', 'waiting_idle'))
        AND (CAST(${progress ?? null} AS INTEGER) IS NULL OR (
          capabilities->'update'->>'state' = 'downloading'
          AND capabilities->'update'->>'targetVersion' = ${report.version}
          AND coalesce(CAST(capabilities->'update'->>'downloadProgress' AS INTEGER),-1) < ${progress ?? null}
        ))`;
      }).pipe(queryFamily("updates.store"), queryRpc),
    );
  }
}
