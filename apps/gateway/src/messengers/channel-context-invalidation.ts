import type { SqlClient } from "effect/sql";

/** Called inside the ingest transaction, before the next reader can use obsolete evidence. */
export function invalidateChannelSources(sql: SqlClient.SqlClient, route: string, channel: string, corrected: string) {
  return sql.onDialectOrElse({
    sqlite: () => sql`INSERT INTO canopy_slack_invalidate(route,channel,stale,corrected)
      VALUES(${route},${channel},json_array(${corrected}),${corrected})`,
    orElse: () =>
      sql`SELECT invalidate_slack_context_sources(${route},${channel},ARRAY[${corrected}]::text[],${corrected})`,
  });
}
