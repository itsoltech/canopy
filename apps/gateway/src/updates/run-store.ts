import { runDatabase } from "../database-runner.ts";
import { jsonRows } from "../sql-values.ts";
import { databaseNow, isSqlite } from "../store/storage-sql.ts";
import { fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { CoreRuntime } from "../core/core.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";

/** The existing private user settings row scopes the run and survives gateway replacement. */
export class UpdateRunStore {
  constructor(
    readonly runtime: CoreRuntime,
    readonly owner: string,
  ) {}

  async read(): Promise<ui.UpdateRun | undefined> {
    const owner = this.owner;

    const rows = await runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql<{
          run: JsonValue | null;
        }>`SELECT settings->'updateRun' AS run FROM user_settings WHERE user_id = ${owner}`.pipe(
          Effect.map(jsonRows(sql, "run")),
        );
      }).pipe(queryFamily("updates.store"), queryRpc),
    );

    return rows[0]?.run ? fromJson(ui.UpdateRunSchema, rows[0].run) : undefined;
  }

  async write(run: ui.UpdateRun, departure?: ui.GatewayDeparture): Promise<void> {
    // Internal progress does not invalidate optimistic edits of the user's visible settings.
    const owner = this.owner;

    const value = JSON.stringify({
      updateRun: toJson(ui.UpdateRunSchema, run),
      ...(departure && { gatewayDeparture: toJson(ui.GatewayDepartureSchema, departure) }),
    });

    await runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const settings = !isSqlite(sql)
          ? sql`user_settings.settings || EXCLUDED.settings`
          : departure
            ? sql`json_set(user_settings.settings,'$.updateRun',excluded.settings->'updateRun','$.gatewayDeparture',excluded.settings->'gatewayDeparture')`
            : sql`json_set(user_settings.settings,'$.updateRun',excluded.settings->'updateRun')`;

        yield* sql`INSERT INTO user_settings (user_id, settings, version) VALUES (${owner}, ${value}, 1)
        ON CONFLICT (user_id) DO UPDATE SET settings = ${settings}, updated_at = ${databaseNow(sql)}
        WHERE user_settings.settings->'updateRun' IS DISTINCT FROM EXCLUDED.settings->'updateRun'`;
      }).pipe(queryFamily("updates.store"), queryRpc),
    );
  }
}
