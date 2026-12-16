import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { bots } from "@canopy/contracts";
import { Effect } from "effect";
import { Invalid } from "../store/errors.ts";
import { isUuid } from "../store/uuid.ts";
import { jsonRows } from "./storage.ts";
import type { VaultDb } from "./vault-entries.ts";

const results = new Map([
  ["save", "saved"],
  ["granted", "granted"],
  ["declined", "declined"],
  ["reported", "reported"],
  ["revoke", "revoked"],
  ["delete", "deleted"],
  ["read_site_stats", "read"],
  ["browser_fill", "released"],
  ["browser_login", "released"],
  ["browser_restore", "released"],
]);

// Snapshot metadata while the request still exists. Do not retain prompts, checkout paths, entry names or values.
export function audit(
  sql: VaultDb,
  owner: string,
  action: string,
  id: string,
  botId: string,
  taskId?: string,
  deleted?: { origin: string; kind: string; fields: string },
) {
  return Effect.gen(function* () {
    const [scope] = deleted
      ? [deleted]
      : action === "save"
        ? yield* sql<{
            origin: string;
            kind: string;
            fields: string;
          }>`SELECT origin,kind,fields FROM personal_vault_entries WHERE owner_user_id=${owner} AND id=${id}`
        : yield* sql<{
            origin: string;
            kind: string;
            fields: string;
            purpose: string;
            turn_id: string;
          }>`SELECT origin,operation AS kind,fields,details->>'purpose' AS purpose,turn_id
       FROM personal_vault_requests WHERE owner_user_id=${owner} AND bot_id=${botId} AND id=${id}`;

    const details = {
      botId,
      origin: scope?.origin,
      operation: scope?.kind,
      fields: scope?.fields,
      taskId: taskId ?? (scope && "turn_id" in scope ? scope.turn_id : ""),
      purpose: scope && "purpose" in scope ? scope.purpose : "",
    };

    yield* sql`INSERT INTO audit_log(id,actor_user_id,action,target_type,target_id,details)
    VALUES(${Bun.randomUUIDv7()},${owner},${"vault_" + action},'personal_vault',${id},${JSON.stringify(details)})`;
  });
}

interface Activity {
  id: string;
  created_at: string;
  bot_id: string;
  bot_name: string;
  origin: string;
  operation: string;
  fields: string[];
  action: string;
  purpose: string;
  task_id: string;
}

const limit = 40;

export function vaultActivity(sql: VaultDb, owner: string, cursor?: string) {
  return Effect.gen(function* () {
    const invalid = () => Effect.fail(new Invalid("Refresh your vault history."));

    if (cursor && !isUuid(cursor)) return yield* invalid();

    const after = cursor
      ? (yield* sql<{
          created_at: string;
        }>`SELECT created_at FROM audit_log WHERE actor_user_id=${owner} AND target_type='personal_vault' AND id=${cursor}`)[0]
      : undefined;

    if (cursor && !after) return yield* invalid();

    const rows = yield* sql<Activity>`SELECT a.id,a.created_at,a.details->>'botId' AS bot_id,
    coalesce(b.configuration->>'name','') AS bot_name,coalesce(a.details->>'origin','') AS origin,
    coalesce(a.details->>'operation','') AS operation,coalesce(a.details->>'fields','[]') AS fields,
    substr(a.action,7) AS action,coalesce(a.details->>'purpose','') AS purpose,coalesce(a.details->>'taskId','') AS task_id
    FROM audit_log a LEFT JOIN bots b ON b.id=a.details->>'botId' AND b.owner_user_id=a.actor_user_id
    WHERE a.actor_user_id=${owner} AND a.target_type='personal_vault' AND a.action GLOB 'vault_*'
    ${after && cursor ? sql`AND (a.created_at,a.id)<(${after.created_at},${cursor})` : sql``}
    ORDER BY a.created_at DESC,a.id DESC LIMIT ${limit + 1}`.pipe(jsonRows(sql, "fields"));

    const activity = rows.slice(0, limit).map((row) =>
      create(bots.VaultActivitySchema, {
        id: row.id,
        createdAt: timestampFromDate(new Date(row.created_at)),
        botId: row.bot_id,
        botName: row.bot_name,
        origin: row.origin,
        operation: row.operation,
        fields: row.fields,
        action: row.action,
        purpose: row.purpose,
        taskId: row.task_id,
        result: results.get(row.action) ?? "",
      }),
    );

    return { activity, nextActivityCursor: rows.length > limit ? (activity.at(-1)?.id ?? "") : "" };
  });
}
