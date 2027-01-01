import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export const gatewayTurnsIdle = SqlClient.SqlClient.use((sql) =>
  sql<{ idle: boolean }>`SELECT NOT EXISTS (SELECT 1 FROM turns WHERE status = 'running')
    AND NOT EXISTS (SELECT 1 FROM bot_turns WHERE status = 'running') AS idle`.pipe(
    Effect.map((rows) => Boolean(rows[0]?.idle)),
  ),
);
