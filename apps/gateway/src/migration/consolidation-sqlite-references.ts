import { Effect } from "effect";
import { databaseNow } from "../store/storage-sql.ts";
import { ident, staged, type Database } from "@canopy/consolidation/catalog";
import { rewriteParents, rewritePins, routedRef } from "./consolidation-sqlite-routes.ts";
import type { ConsolidationBlocker, ConsolidationInput } from "@canopy/consolidation/types";

export function rewriteSqliteReferences(sql: Database, input: ConsolidationInput) {
  return Effect.gen(function* () {
    const source = input.source.nodeId;
    yield* rewriteParents(sql, "temp.cc_threads", source, input.target.ownerUserId);
    yield* sql`UPDATE temp.cc_bot_turns SET remote_recipient_ref=${routedRef(sql, "remote_recipient_ref", "'bot'", source)}
      WHERE instr(remote_recipient_ref,'~')>0`;
    yield* sql`UPDATE temp.cc_bot_messages SET sender_id=${routedRef(sql, "sender_id", "'bot'", source)},
      recipient_id=${routedRef(sql, "recipient_id", "'bot'", source)} WHERE instr(sender_id,'~')>0 OR instr(recipient_id,'~')>0`;
    yield* sql`UPDATE temp.cc_schedules SET new_thread=CASE WHEN project_id IS NOT NULL THEN json_set(new_thread,'$.projectId',project_id) END
      WHERE json_type(new_thread,'$.projectId') IS NOT NULL`;
    yield* sql`UPDATE temp.cc_bots AS b SET configuration=json_set(configuration,'$.mcpServerIds',json((
      SELECT json_group_array(json(coalesce(CASE WHEN m.target_id IS NOT NULL THEN json_quote(m.target_id) END,b.configuration->('$.mcpServerIds['||j.key||']'))) ORDER BY j.key)
      FROM json_each(b.configuration,'$.mcpServerIds') j LEFT JOIN temp.cc_merge m
        ON m.table_name='connector_accounts' AND m.source_id=j.value
    ))) WHERE json_type(configuration,'$.mcpServerIds')='array'`;
    yield* rewriteTriggerProjects(sql);
    yield* rewriteBotProjects(sql, source);
    yield* sql`UPDATE temp.cc_bot_approval_rules AS r SET revoked_at=coalesce(r.revoked_at,${databaseNow(sql)})
      FROM temp.cc_merge m WHERE r.kind='connector' AND m.table_name='connector_accounts' AND m.source_id=r.target_id`;
    yield* rewritePins(sql, source, false, input.target.ownerUserId);
    yield* sql`CREATE INDEX temp.cc_merge_sources ON cc_merge(table_name,source_id)`;

    return yield* checkReferences(sql);
  });
}

function rewriteTriggerProjects(sql: Database) {
  return Effect.gen(function* () {
    yield* sql`UPDATE temp.cc_bot_trigger_scopes AS s SET ref_id=m.target_id FROM temp.cc_merge m
      WHERE m.table_name='projects' AND s.kind='project' AND s.ref_id=m.source_id AND m.target_id IS NOT m.source_id`;
    yield* sql`DELETE FROM temp.cc_bot_trigger_scopes WHERE rowid NOT IN (
      SELECT min(rowid) FROM temp.cc_bot_trigger_scopes GROUP BY trigger_id,kind,ref_id)`;
    yield* sql`UPDATE temp.cc_bot_routines AS r SET filter=json_set(r.filter,'$.scope.project',json((
      SELECT json_group_array(v ORDER BY v) FROM (SELECT DISTINCT coalesce(m.target_id,p.value) AS v
        FROM json_each(r.filter,'$.scope.project') p LEFT JOIN temp.cc_merge m
          ON m.table_name='projects' AND m.source_id=p.value))))
      WHERE r.kind='trigger' AND json_type(r.filter,'$.scope.project')='array'`;
  });
}

// Preserve an explicit project selection only for a project imported with the same identity.
// A qualified selection of a merged project keeps its original source qualifier.
function rewriteBotProjects(sql: Database, source: string) {
  return sql`UPDATE temp.cc_bots AS b SET configuration=json_set(configuration,'$.projectScope.projectIds',json((
    SELECT json_group_array(v ORDER BY v) FROM (
      SELECT DISTINCT CASE WHEN suffix IN ('',substr(${source},1,16))
        AND EXISTS(SELECT 1 FROM temp.cc_projects p WHERE p.id=base)
        AND NOT EXISTS(SELECT 1 FROM temp.cc_merge m WHERE m.table_name='projects' AND m.source_id=base) THEN base
        WHEN instr(value,'~')=0 THEN value||'~'||substr(${source},1,16) ELSE value END AS v FROM (
        SELECT value,CASE WHEN instr(value,'~')=0 THEN value ELSE substr(value,1,instr(value,'~')-1) END AS base,
          CASE WHEN instr(value,'~')=0 THEN '' ELSE substr(value,instr(value,'~')+1) END AS suffix
          FROM json_each(b.configuration,'$.projectScope.projectIds')
      )
    )))) WHERE json_type(configuration,'$.projectScope.allProjects')='false'
      AND json_type(configuration,'$.projectScope.projectIds')='array'
      AND NOT EXISTS(SELECT 1 FROM json_each(b.configuration,'$.projectScope.projectIds') p
        GROUP BY canopy_lower(CAST(p.value AS TEXT)) HAVING count(*)>1 OR max(p.type<>'text'))`;
}

const secretFields = [
  ["provider_instances", ["api_key", "env"]],
  ["provider_instance_workers", ["overrides"]],
  ["worker_configs", ["config"]],
  ["worker_config_history", ["config"]],
  ["connector_accounts", ["legacy_headers"]],
  ["bot_mcp_servers", ["headers"]],
] as const;

export function checkReferences(sql: Database) {
  return Effect.gen(function* () {
    const blockers: ConsolidationBlocker[] = [];

    for (const [table, fields] of secretFields) {
      for (const field of fields) {
        const name = staged(table, sql);
        const col = ident(field);

        const missing = yield* sql.unsafe<{ key: string }>(`SELECT s.__source_key AS key FROM ${name} s
          WHERE EXISTS(SELECT 1 FROM json_tree(s.${col}) j WHERE j.key='secretRef'
            AND NOT EXISTS(SELECT 1 FROM temp.cc_secrets d WHERE d.id=j.value)
            AND NOT EXISTS(SELECT 1 FROM temp.cc_merge m WHERE m.table_name='secrets' AND m.source_id=j.value))
          ORDER BY key LIMIT 10`);

        blockers.push(...missing.map(({ key }) => ({ table, key, reason: "unmapped_secret_reference" })));
        yield* sql.unsafe(`UPDATE ${name} AS s SET ${col}=canopy_remap_secret_refs(${col},
          (SELECT json_group_object(source_id,target_id) FROM temp.cc_merge WHERE table_name='secrets'))
          WHERE EXISTS(SELECT 1 FROM json_tree(s.${col}) j JOIN temp.cc_merge m ON m.source_id=j.value
            WHERE j.key='secretRef' AND m.table_name='secrets')`);
      }
    }

    const checks = [
      [
        "schedules",
        "coalesce(s.new_thread->>'workspaceId','')<>''",
        "cc_project_workspaces w",
        "w.id=s.new_thread->>'workspaceId' AND w.project_id=s.project_id",
        "unmapped_schedule_workspace",
      ],
      [
        "worktree_settings",
        "s.project_id IS NOT NULL",
        "cc_projects p",
        "p.id=s.project_id",
        "unmapped_worktree_settings_project",
      ],
      [
        "worktree_settings",
        "s.worker_id IS NOT NULL",
        "cc_workers w",
        "w.id=s.worker_id",
        "unmapped_worktree_settings_worker",
      ],
      [
        "bots",
        "coalesce(s.configuration->>'workerId','')<>''",
        "cc_workers w",
        "w.id=s.configuration->>'workerId'",
        "unmapped_bot_worker",
      ],
    ] as const;

    for (const [table, when, from, on, reason] of checks) {
      const rows = yield* sql.unsafe<{ key: string }>(`SELECT s.__source_key AS key FROM ${staged(table, sql)} s
        WHERE ${when} AND NOT EXISTS(SELECT 1 FROM temp.${from} WHERE ${on}) ORDER BY key LIMIT 10`);

      blockers.push(...rows.map(({ key }) => ({ table, key, reason })));
    }

    return blockers;
  });
}
