import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { isSqlite } from "../store/storage-sql.ts";

interface ActivityRow {
  day: string;
  threads: bigint;
  subagents: bigint;
  turns: bigint;
  messages: bigint;
  agents: bigint;
  period_agents: bigint;
  tracking_since: string;
}

/** `getOwnerActivity` for callers outside the database layer. */
export const ownerActivity = (owner: string) => SqlClient.SqlClient.use((sql) => getOwnerActivity(sql, owner));

export function getOwnerActivity(sql: SqlClient.SqlClient, owner: string) {
  return Effect.gen(function* () {
    if (!isSqlite(sql)) return yield* Effect.fail(new ConnectError("Activity requires SQLite.", Code.Unimplemented));

    const rows = yield* sql<ActivityRow>`
      WITH RECURSIVE calendar(day) AS (
        SELECT date('now', '-364 days')
        UNION ALL
        SELECT date(day, '+1 day') FROM calendar WHERE day < date('now')
      ), profiles AS (
        SELECT day, provider, profile_id FROM owner_activity_agents
        WHERE owner_user_id = ${owner} AND day BETWEEN date('now', '-364 days') AND date('now')
      ), daily_agents AS (
        SELECT day, count(*) AS agents FROM profiles GROUP BY day
      ), period_agents AS (
        SELECT count(*) AS agents FROM (SELECT DISTINCT provider, profile_id FROM profiles)
      )
      SELECT c.day, coalesce(d.threads, 0) AS threads, coalesce(d.subagents, 0) AS subagents,
        coalesce(d.turns, 0) AS turns, coalesce(d.messages, 0) AS messages, coalesce(a.agents, 0) AS agents,
        p.agents AS period_agents, coverage.tracking_since
      FROM calendar c
      LEFT JOIN owner_activity_days d ON d.owner_user_id = ${owner} AND d.day = c.day
      LEFT JOIN daily_agents a ON a.day = c.day
      CROSS JOIN period_agents p CROSS JOIN owner_activity_coverage coverage
      ORDER BY c.day`.pipe(Effect.provideService(SqlClient.SafeIntegers, true));

    const totals = create(ui.OwnerActivityCountsSchema, { agents: rows[0]?.period_agents ?? 0n });

    const days = rows.map((row) => {
      const counts = create(ui.OwnerActivityCountsSchema, {
        threads: row.threads,
        subagents: row.subagents,
        turns: row.turns,
        messages: row.messages,
        agents: row.agents,
      });

      totals.threads += counts.threads;
      totals.subagents += counts.subagents;
      totals.turns += counts.turns;
      totals.messages += counts.messages;

      return create(ui.OwnerActivityDaySchema, { day: row.day, counts });
    });

    return create(ui.GetOwnerActivityResponseSchema, { days, totals, trackingSince: rows[0]?.tracking_since ?? "" });
  });
}
