import { runDatabase } from "../database-runner.ts";
import { databaseNow, isSqlite } from "../store/storage-sql.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { CoreRuntime } from "../core/core.ts";

/** Owner's acknowledgement survives a gateway restart before the app receives its dismissal. */
export class AppUpdateDismissals {
  private cached: Promise<string> | undefined;
  constructor(
    private readonly runtime: CoreRuntime,
    private readonly owner: string,
  ) {}

  read() {
    const owner = this.owner;

    return (this.cached ??= runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const rows = yield* sql<{ request_id: string | null }>`SELECT settings->>'appUpdateDismissal' AS request_id
        FROM user_settings WHERE user_id = ${owner}`;

        return rows[0]?.request_id ?? "";
      }),
    ));
  }

  async write(requestId: string) {
    const owner = this.owner;
    const value = JSON.stringify({ appUpdateDismissal: requestId });
    await runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO user_settings (user_id, settings, version) VALUES (${owner}, ${value}, 1)
        ON CONFLICT (user_id) DO UPDATE SET settings = ${
          isSqlite(sql)
            ? sql`json_patch(user_settings.settings,excluded.settings)`
            : sql`user_settings.settings || EXCLUDED.settings`
        }, updated_at = ${databaseNow(sql)}`;
      }),
    );
    this.cached = Promise.resolve(requestId);
  }
}
