import { delegationStopped } from "./delegation-stop.ts";
import { isSqlite } from "./storage-sql.ts";
import { SqlClient } from "effect/sql";
import { Effect } from "effect";

export function threadToolRestrictions(owner: string, threadId: string, turnId: string | null) {
  return SqlClient.SqlClient.use((sql) =>
    sql<{
      restricted: boolean;
      stopped: boolean;
    }>`SELECT settings->>'browserOnly'=${isSqlite(sql) ? 1 : "true"} AS restricted,
      ${delegationStopped(sql, sql`th.id`, sql`${turnId}`)} AS stopped
      FROM threads th WHERE id=${threadId} AND owner_user_id=${owner}`.pipe(Effect.map(([row]) => row)),
  );
}
