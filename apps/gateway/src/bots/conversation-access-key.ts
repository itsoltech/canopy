import { rowLock, isSqlite } from "./storage.ts";
import { Effect, Schema } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { availableConnector } from "../github/installed-repositories.ts";
import { botThreadConnection } from "../store/module-access.ts";

/** Workers treat this key as opaque. The gateway also uses it to recheck the authority used to build the payload. */
export const OWNER_CONTEXT_PREFIX = "owner/";

export function ownerContextKey(accessKey: string) {
  return `${OWNER_CONTEXT_PREFIX}${accessKey}/`;
}

function grantedConnector(sql: SqlClient.SqlClient, owner: string, bot: string) {
  return sql`a.owner_user_id=${owner} AND a.status IN ('connected','error') AND (a.all_bots
    OR EXISTS (SELECT 1 FROM connector_bot_grants cg WHERE cg.account_id=a.id AND cg.bot_id=${bot}))`;
}

/** Final handoff follows the order of GitHub and connector grant edits, then bot settings and messenger routes. */
export function lockBotConversationAccess(sql: SqlClient.SqlClient, owner: string, bot: string) {
  const grant = grantedConnector(sql, owner, bot);

  return Effect.gen(function* () {
    yield* sql`SELECT g.id FROM github_accounts g WHERE g.owner_user_id=${owner} AND EXISTS (
      SELECT 1 FROM connector_accounts a WHERE a.github_account_id=g.id AND ${grant}) ORDER BY g.id ${rowLock(sql, sql`FOR SHARE`)}`;
    yield* sql`SELECT a.id FROM connector_accounts a WHERE ${grant} ORDER BY a.id ${rowLock(sql, sql`FOR SHARE`)}`;
    yield* sql`SELECT id FROM bots WHERE id=${bot} AND owner_user_id=${owner} ${rowLock(sql, sql`FOR SHARE`)}`;
  });
}

function readBotConversationAccess(sql: SqlClient.SqlClient, owner: string, bot: string, includeContinuity: boolean) {
  const sqlite = isSqlite(sql);
  const threads = botThreadConnection(sql, owner);

  const scope = sqlite
    ? sql`json(b.configuration->'projectScope'),json(b.configuration->'files'),
        json(b.configuration->'webAccess'),json(b.configuration->'trustedRunPermissions'),json(CASE WHEN ${threads} THEN 'true' ELSE 'false' END)`
    : sql`b.configuration->'projectScope',b.configuration->'files',b.configuration->'webAccess',b.configuration->'trustedRunPermissions',${threads}`;

  const key = sqlite
    ? sql`config_content_hash(json_array(${scope},json((SELECT CASE WHEN count(*)>0 THEN json_group_array(
        json_array(id,revision,status,md5(canopy_pg_jsonb_text(tools)),github_revision) ORDER BY id)
        END FROM authorized_connectors)))) || b.history_generation`
    : hashJson(
        sql,
        sql`jsonb_build_array(${scope},(SELECT jsonb_agg(
          jsonb_build_array(id,revision,status,md5(tools::text),github_revision) ORDER BY id) FROM authorized_connectors))`,
      );

  return sql<{
    key: string;
    non_connector_key?: string;
    connector_fingerprints_json?: string;
  }>`WITH authorized_connectors AS (
    SELECT a.id,a.revision,a.status,a.tools,g.revision AS github_revision
    FROM connector_accounts a LEFT JOIN github_accounts g
      ON g.id=a.github_account_id AND g.owner_user_id=a.owner_user_id
    WHERE ${grantedConnector(sql, owner, bot)} AND ${availableConnector(sql, owner, "a")}
  )
  SELECT ${key} AS key ${includeContinuity ? continuityColumns(sql, scope) : sql``}
  FROM bots b WHERE b.id=${bot} AND b.owner_user_id=${owner}`.pipe(Effect.map(([row]) => row));
}

function hashJson(sql: SqlClient.SqlClient, value: Statement.Fragment) {
  return isSqlite(sql)
    ? sql`config_content_hash(${value})`
    : sql`encode(sha256(convert_to((${value})::text,'UTF8')),'hex')`;
}

function continuityColumns(sql: SqlClient.SqlClient, scope: Statement.Fragment) {
  const sqlite = isSqlite(sql);

  const nonConnectorKey = hashJson(
    sql,
    sqlite ? sql`json_array(${scope},b.history_generation)` : sql`jsonb_build_array(${scope})`,
  );

  // Keep the 64-bit revisions exact even when the SQL JSON passes through JavaScript.
  const identity = sql`id,CAST(revision AS TEXT),status,CAST(github_revision AS TEXT)`;

  const fingerprint = hashJson(
    sql,
    sqlite ? sql`json_array(${identity},json(tools))` : sql`jsonb_build_array(${identity},tools)`,
  );

  const fingerprints = sqlite
    ? sql`json_group_object(id,${fingerprint})`
    : sql`COALESCE(jsonb_object_agg(id,${fingerprint}),'{}'::jsonb)::text`;

  return sql`,${nonConnectorKey} AS non_connector_key,
    (SELECT ${fingerprints} FROM authorized_connectors) AS connector_fingerprints_json`;
}

const decodeFingerprints = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)));

export interface BotConversationAccess {
  key: string;
  nonConnectorKey: string;
  connectorFingerprints: Record<string, string>;
}

export function botConversationAccess(sql: SqlClient.SqlClient, owner: string, bot: string) {
  return readBotConversationAccess(sql, owner, bot, true).pipe(
    Effect.map((row): BotConversationAccess | undefined =>
      row?.non_connector_key && row.connector_fingerprints_json
        ? {
            key: row.key,
            nonConnectorKey: row.non_connector_key,
            connectorFingerprints: decodeFingerprints(row.connector_fingerprints_json),
          }
        : undefined,
    ),
  );
}

/** Durable admission uses the full access key, including every connector account and its revision. */
export function botConversationAccessKey(sql: SqlClient.SqlClient, owner: string, bot: string) {
  return readBotConversationAccess(sql, owner, bot, false).pipe(Effect.map((row) => row?.key ?? ""));
}
