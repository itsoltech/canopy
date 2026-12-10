import { Effect } from "effect";
import type { Database } from "@canopy/consolidation/catalog";
import type { ConsolidationBlocker, ConsolidationInput } from "@canopy/consolidation/types";

export function rebaseSqliteMemory(sql: Database, input: ConsolidationInput) {
  return Effect.gen(function* () {
    yield* sql`UPDATE temp.cc_agent_memory_notes AS n SET scope_key=s.scope_key FROM temp.cc_agent_memory_scopes s
      WHERE s.__source_key=json_array(${input.source.ownerUserId},n.scope_key)`;
    yield* sql`CREATE TEMP TABLE cc_memory_principals AS
      SELECT 'conversation:'||r.bot_id||':'||c.id AS audience FROM temp.cc_bot_channel_conversations c JOIN temp.cc_bot_channel_routes r ON r.id=c.route_id
      UNION ALL SELECT 'routine:'||bot_id||':'||id FROM temp.cc_bot_routines
      UNION ALL SELECT 'turn:'||bot_id||':'||id FROM temp.cc_bot_turns`;
    yield* sql`CREATE INDEX temp.cc_principal_audience ON cc_memory_principals(audience)`;

    for (const table of ["temp.cc_threads", "temp.cc_schedules"]) {
      yield* sql`UPDATE ${sql.unsafe(table)} AS s SET memory_audience='legacy:consolidation:'||${input.source.nodeId}||':'||canopy_sha256(s.memory_audience)
        WHERE s.memory_audience<>'' AND NOT EXISTS(SELECT 1 FROM temp.cc_memory_principals p WHERE p.audience=s.memory_audience)`;
    }

    return yield* sql<ConsolidationBlocker>`SELECT 'threads' AS "table",t.id AS key,'destination_memory_audience_collision' AS reason FROM main.threads t
      WHERE t.owner_user_id=${input.target.ownerUserId} AND t.memory_audience<>'' AND EXISTS(SELECT 1 FROM temp.cc_memory_principals p WHERE p.audience=t.memory_audience)
      UNION ALL SELECT 'schedules',s.id,'destination_memory_audience_collision' FROM main.schedules s JOIN main.projects p ON p.id=s.project_id
      WHERE p.owner_user_id=${input.target.ownerUserId} AND s.memory_audience<>'' AND EXISTS(SELECT 1 FROM temp.cc_memory_principals a WHERE a.audience=s.memory_audience)
      ORDER BY key LIMIT 10`;
  });
}
