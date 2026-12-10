import { runDatabase } from "../database-runner.ts";
import { jsonRows } from "../sql-values.ts";
import { databaseNow, isSqlite } from "../store/storage-sql.ts";
import { create, fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { CoreRuntime } from "../core/core.ts";
import { isUuid } from "../store/agent-bus-queries.ts";

type Row = { worker_id: string; device_id: string; state: JsonValue; command: JsonValue };

export class DesktopUpdateStore {
  constructor(
    readonly runtime: CoreRuntime,
    readonly owner: string,
  ) {}

  async list() {
    const owner = this.owner;

    const rows = await runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql<Row>`SELECT u.* FROM desktop_updates u
        JOIN workers w ON w.id = u.worker_id JOIN mobile_devices d ON d.id = u.device_id
        WHERE u.owner_user_id = ${owner} AND w.owner_user_id = ${owner}
        AND d.owner_user_id = ${owner} AND w.revoked_at IS NULL AND w.archived_at IS NULL
        AND d.revoked_at IS NULL AND d.client_kind = 'desktop'`.pipe(Effect.map(jsonRows(sql, "state", "command")));
      }),
    );

    return rows.map((r) => ({
      workerId: r.worker_id,
      deviceId: r.device_id,
      state: fromJson(ui.DesktopUpdateStateSchema, r.state),
      command: fromJson(ui.DesktopUpdateCommandSchema, r.command),
    }));
  }

  async bind(workerId: string, deviceId: string, sessionCurrent: () => boolean, replaceDeviceId?: string) {
    if (!isUuid(workerId) || !isUuid(deviceId)) return undefined;
    const owner = this.owner;

    return runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const [row] = yield* sql<{
              command: JsonValue;
            }>`INSERT INTO desktop_updates (worker_id, device_id, owner_user_id)
        SELECT w.id, d.id, ${owner} FROM workers w, mobile_devices d
        WHERE w.id = ${workerId} AND d.id = ${deviceId}
        AND w.owner_user_id = ${owner} AND d.owner_user_id = ${owner}
        AND w.revoked_at IS NULL AND w.archived_at IS NULL AND d.revoked_at IS NULL
        AND d.client_kind = 'desktop' AND w.capabilities->'update'->>'installKind' = 'desktop'
        ON CONFLICT (worker_id) DO UPDATE SET device_id = EXCLUDED.device_id,
          state = CASE WHEN desktop_updates.device_id = EXCLUDED.device_id THEN desktop_updates.state ELSE '{}' END,
          command = CASE WHEN desktop_updates.device_id = EXCLUDED.device_id THEN desktop_updates.command ELSE '{}' END
        WHERE desktop_updates.owner_user_id = EXCLUDED.owner_user_id AND (
          desktop_updates.device_id = EXCLUDED.device_id OR desktop_updates.device_id = ${replaceDeviceId ?? null}
          OR EXISTS (SELECT 1 FROM mobile_devices old WHERE old.id = desktop_updates.device_id AND old.revoked_at IS NOT NULL)
        )
        RETURNING command`.pipe(Effect.map(jsonRows(sql, "command")));

            // A live session at this point has proved the binding. A later disconnect can lose the acknowledgement.
            if (!sessionCurrent())
              return yield* Effect.fail(new ConnectError("Desktop session not confirmed", Code.FailedPrecondition));

            return row && fromJson(ui.DesktopUpdateCommandSchema, row.command);
          }),
        );
      }),
    );
  }

  async save(
    workerId: string,
    deviceId: string,
    state: ui.DesktopUpdateState,
    command?: ui.DesktopUpdateCommand,
    action?: string,
  ) {
    if (!isUuid(workerId) || !isUuid(deviceId)) return false;
    const owner = this.owner;

    return runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const rows =
              yield* sql`UPDATE desktop_updates SET state = ${JSON.stringify(toJson(ui.DesktopUpdateStateSchema, state))},
          command = CASE WHEN ${!!command} THEN ${JSON.stringify(toJson(ui.DesktopUpdateCommandSchema, command ?? create(ui.DesktopUpdateCommandSchema)))}${isSqlite(sql) ? sql`` : sql`::jsonb`} ELSE command END,
          updated_at = ${databaseNow(sql)} WHERE worker_id = ${workerId} AND device_id = ${deviceId}
          AND owner_user_id = ${owner}
          AND EXISTS (SELECT 1 FROM workers w, mobile_devices d WHERE w.id = desktop_updates.worker_id
            AND d.id = desktop_updates.device_id AND w.owner_user_id = ${owner} AND d.owner_user_id = ${owner}
            AND w.revoked_at IS NULL AND w.archived_at IS NULL AND d.revoked_at IS NULL)
          RETURNING worker_id`;

            if (rows.length && action)
              yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id, details)
          VALUES (${Bun.randomUUIDv7()}, ${owner}, ${action}, 'worker', ${workerId},
          ${JSON.stringify({
            deviceId,
            requestId: state.requestId,
            version: state.targetVersion || state.availableVersion,
            outcome: state.phase,
            reason: state.reason,
          })})`;

            return rows.length > 0;
          }),
        );
      }),
    );
  }
}
