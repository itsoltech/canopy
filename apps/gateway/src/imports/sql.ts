import type { SqlClient, Statement } from "effect/sql";
import { isSqlite } from "../store/storage-sql.ts";

export function appendWarning(sql: SqlClient.SqlClient, reason: string) {
  return isSqlite(sql)
    ? sql`json_insert(warnings,'$[#]',${reason})`
    : sql`warnings || ${JSON.stringify([reason])}::jsonb`;
}

export function historyTarget(sql: SqlClient.SqlClient) {
  return isSqlite(sql) ? sql`json_set(target,'$.mode','history')` : sql`jsonb_set(target,'{mode}','"history"')`;
}

export function creationEpoch(sql: SqlClient.SqlClient) {
  return isSqlite(sql)
    ? sql`(SELECT (CASE WHEN micros<0 THEN '-' ELSE '' END) || (abs(micros)/1000000) || '.' || printf('%06d',abs(micros)%1000000)
        FROM (SELECT unixepoch(substr(p.created_at,1,19))*1000000 + CAST(substr(p.created_at,21,6) AS integer) AS micros))`
    : sql`extract(epoch FROM p.created_at)::text`;
}

/** Preserve the UTC rendering of row timestamps in PostgreSQL's to_jsonb(row). */
function pgJsonTime(sql: SqlClient.SqlClient, field: Statement.Fragment) {
  return sql`rtrim(rtrim(substr(${field},1,26),'0'),'.') || '+00:00'`;
}

export function accountFingerprint(sql: SqlClient.SqlClient) {
  if (!isSqlite(sql))
    return sql`md5(jsonb_build_array(to_jsonb(p),(SELECT jsonb_agg(to_jsonb(w) ORDER BY w.worker_id)
    FROM provider_instance_workers w WHERE w.harness=p.harness AND w.instance_id=p.id))::text)`;

  return sql`md5(canopy_pg_jsonb_text(json_array(json_object(
    'harness',p.harness,'id',p.id,'label',p.label,'kind',p.kind,'base_url',p.base_url,
    'api_key',json(p.api_key),'env',json(p.env),'runtime',json(p.runtime),'accent_color',p.accent_color,
    'favorites',json(p.favorites),'hidden_models',json(p.hidden_models),'shown_models',json(p.shown_models),
    'custom_models',json(p.custom_models),'all_workers',json(CASE WHEN p.all_workers THEN 'true' ELSE 'false' END),
    'built_in',json(CASE WHEN p.built_in THEN 'true' ELSE 'false' END),'revision',p.revision,'created_by',p.created_by,
    'created_at',${pgJsonTime(sql, sql`p.created_at`)},'updated_at',${pgJsonTime(sql, sql`p.updated_at`)},'proxy_id',p.proxy_id),
    json((SELECT CASE WHEN count(*)>0 THEN json_group_array(json_object(
      'harness',w.harness,'instance_id',w.instance_id,'worker_id',w.worker_id,
      'enabled',json(CASE w.enabled WHEN 1 THEN 'true' WHEN 0 THEN 'false' ELSE 'null' END),
      'overrides',json(w.overrides),'updated_at',${pgJsonTime(sql, sql`w.updated_at`)},'proxy_id',w.proxy_id
    ) ORDER BY w.worker_id) END FROM provider_instance_workers w WHERE w.harness=p.harness AND w.instance_id=p.id)))))`;
}
