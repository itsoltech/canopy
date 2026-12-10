import type { SqlClient } from "effect/sql";
import { isSqlite } from "./storage-sql.ts";
import { DISPATCHED } from "./turn-select.ts";

export interface ComposerChoiceColumns {
  turn_id: string;
  created_at: Date | string;
  model: string;
  effort: string;
  service_tier?: string;
  permission_mode: string;
}

const choiceColumns = `u.id AS turn_id,u.queued_at AS created_at,
  CASE WHEN u.status='queued' AND NOT ${DISPATCHED}
    THEN coalesce(nullif(u.model,''),t.list_settings->>'model','') ELSE u.model END AS model,
  CASE WHEN u.status='queued' AND NOT ${DISPATCHED}
    THEN coalesce(nullif(u.effort,''),t.list_settings->>'effort','') ELSE u.effort END AS effort,
  CASE WHEN u.status='queued' AND NOT ${DISPATCHED}
    THEN coalesce(nullif(u.service_tier,''),t.list_settings->>'serviceTier','') ELSE u.service_tier END AS service_tier,
  coalesce(nullif(u.permission_mode,''),t.list_settings->>'permissionMode','ASK') AS permission_mode`;

const eligibleChoice = `u.thread_id=t.id AND u.author_user_id=t.owner_user_id
    AND u.trigger='user' AND u.withdrawn IS NULL AND u.rewind_id IS NULL`;

const pgComposerInput = "NOT (u.input ? 'shellCommand')";
const sqliteComposerInput = "NOT canopy_json_has(u.input,'shellCommand')";

const correlatedChoice = (input: string) => `SELECT ${choiceColumns} FROM turns u
  WHERE ${eligibleChoice} AND ${input} ORDER BY u.ordinal DESC LIMIT 1`;

/** Correlated with the owner-scoped thread row, without reading transcript content. */
export const COMPOSER_CHOICE_SELECT = correlatedChoice(pgComposerInput);
export const SQLITE_COMPOSER_CHOICE_SELECT = correlatedChoice(sqliteComposerInput);

export function composerChoiceFrom(sql: SqlClient.SqlClient) {
  return sql`FROM threads t JOIN turns u ON u.id=(SELECT u.id FROM turns u WHERE ${sql.literal(eligibleChoice)}
    AND ${sql.literal(isSqlite(sql) ? sqliteComposerInput : pgComposerInput)}
    ORDER BY u.ordinal DESC LIMIT 1)`;
}

export function composerChoiceColumns(sql: SqlClient.SqlClient) {
  return sql.literal(choiceColumns);
}

export function lastUsedAgentSelect(sql: SqlClient.SqlClient, owner: string) {
  return sql`SELECT t.id,t.provider,t.provider_profile_id,${composerChoiceColumns(sql)} ${composerChoiceFrom(sql)}
    WHERE t.owner_user_id=${owner} AND t.deleted_at IS NULL ORDER BY u.queued_at DESC,t.id DESC LIMIT 1`;
}

/** One indexed candidate per own thread, including archives; materialize only the winning metadata. */
export const LAST_USED_AGENT_SELECT = `SELECT t.id,t.provider,t.provider_profile_id,c.* FROM threads t
  CROSS JOIN LATERAL (${COMPOSER_CHOICE_SELECT}) c
  WHERE t.owner_user_id=$1::uuid AND t.deleted_at IS NULL
  ORDER BY c.created_at DESC,t.id DESC LIMIT 1`;
