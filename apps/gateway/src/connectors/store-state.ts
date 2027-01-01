import { resumeConnectorSetup } from "../bots/connector-continuation.ts";
import { jsonRows } from "../sql-values.ts";
import { databaseNow } from "../store/storage-sql.ts";
import { fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { connectors, ConnectorToolSchema, type ConnectorTool } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { guardsWrites } from "./batch-tools.ts";
import { digest, fail, type Credentials, type AccountRow, type ExecutionSource } from "./records.ts";
import type { ConnectorBase } from "./accounts.ts";
import { connectorTransaction } from "../config-sync/connector-records.ts";
import { removeConnector } from "../config-sync/connector-apply.ts";
import { connectorOAuthState } from "./store-oauth-state.ts";

/** Keep the original principal bound even if saving the OAuth form clears the old credentials. */
function oauthSetupKey(id: string, value: Credentials) {
  const identity = value.oauthSubject ?? value.accountIdentity;

  return identity ? `oauth:${digest(`${id}:${identity}`)}` : "oauth";
}

/** Tools, OAuth apps and state, disconnecting and the execution log. */
export function connectorState(sql: SqlClient.SqlClient, base: ConnectorBase, key: Buffer) {
  const { editable, owned, credentials, view, audit } = base;
  const catalog = (row: AccountRow) => row.tools.map((t) => fromJson(ConnectorToolSchema, t));

  return {
    ...connectorOAuthState(sql, base),
    connectorSetupKey: (row: AccountRow) =>
      row.auth_kind === "oauth" ? oauthSetupKey(row.id, base.unseal(row)) : "headers",
    resumeOAuthSetup: (row: AccountRow, value: Credentials) =>
      resumeConnectorSetup(sql, row, oauthSetupKey(row.id, value)),
    tools: catalog,
    saveTools: (row: AccountRow, tools: ConnectorTool[]) =>
      connectorTransaction(
        sql,
        key,
        Effect.gen(function* () {
          // A transiently incomplete listing must not turn a guarded service back into a raw writer.
          if (row.connector_type === "custom" && !guardsWrites(tools)) {
            const current = yield* owned(row.owner_user_id, row.id, true);

            if (guardsWrites(catalog(current))) return yield* fail("Connector stopped advertising its batch tools.");
          }

          const saved =
            yield* sql`UPDATE connector_accounts SET tools=${JSON.stringify(tools.map((t) => toJson(ConnectorToolSchema, t)))},status='connected',error=NULL,updated_at=${databaseNow(sql)} WHERE id=${row.id} AND owner_user_id=${row.owner_user_id} AND revision=${BigInt(row.revision)} RETURNING id`;

          if (saved.length && row.auth_kind === "headers") yield* resumeConnectorSetup(sql, row, "test");
        }),
      ),
    status: (row: AccountRow, status: string, error?: connectors.ConnectorError) =>
      sql`UPDATE connector_accounts SET status=${status},error=${error ? JSON.stringify(toJson(connectors.ConnectorErrorSchema, error)) : null} WHERE id=${row.id} AND revision=${BigInt(row.revision)}`,
    disconnect: (user: string, id: string) =>
      connectorTransaction(
        sql,
        key,
        Effect.gen(function* () {
          const row = yield* editable(user, id);
          const value = yield* credentials(row);
          yield* sql`UPDATE connector_accounts SET status='disconnected',error=NULL,credentials=NULL,slack_refresh_attempt=NULL,slack_refresh_started_at=NULL,legacy_headers='{}',tools='[]',revision=revision+1,updated_at=${databaseNow(sql)} WHERE id=${row.id}`;
          yield* sql`UPDATE messenger_accounts SET status='disconnected',lease_until=NULL,lease_token=NULL,revision=revision+1
            WHERE connector_account_id=${row.id} AND owner_user_id=${user}`;
          yield* sql`DELETE FROM connector_oauth_states WHERE account_id=${row.id}`;

          // Legacy encrypted headers have been copied by reference. Remove only this account's owned secret rows.
          for (const ref of Object.values(row.legacy_headers))
            yield* sql`DELETE FROM secrets WHERE id=${ref.secretRef} AND owner_user_id=${user} AND substr(name,1,8)='bot-mcp-'`;
          yield* audit({ userId: user, accountId: row.id }, "disconnect", "disconnected");

          return { row, value, account: yield* view(yield* owned(user, id)) };
        }),
      ),
    /**
     * Drop the account without revoking its recoverable credentials; audit stays, unlinked. With `expectedRevision`
     * an account changed since stays ("changed"); the check holds the account's lock until the delete commits.
     * `receipt` runs last in the same transaction (imports, docs/import.md "Blokady").
     */
    remove: (
      user: string,
      id: string,
      options: {
        readonly expectedRevision?: bigint;
        readonly receipt?: (sql: SqlClient.SqlClient) => Effect.Effect<void>;
        readonly changedReceipt?: (sql: SqlClient.SqlClient) => Effect.Effect<void>;
      } = {},
    ) =>
      connectorTransaction(
        sql,
        key,
        Effect.gen(function* () {
          const row = yield* editable(user, id);

          if (options.expectedRevision !== undefined && BigInt(row.revision) !== options.expectedRevision) {
            if (options.changedReceipt) yield* options.changedReceipt(sql);

            return "changed" as const;
          }

          yield* removeConnector(sql, user, row.id);
          yield* sql`INSERT INTO connector_audit(owner_user_id,tool,outcome) VALUES (${user},'delete','deleted')`;

          if (options.receipt) yield* options.receipt(sql);

          return "removed" as const;
        }),
      ),
    execution: (id: string) =>
      sql<{
        fingerprint: string;
        tool: string;
        status: string;
        result: JsonValue | null;
      }>`SELECT fingerprint,tool,status,result FROM connector_executions WHERE id=${id}`.pipe(
        Effect.map(jsonRows(sql, "result")),
        Effect.map((r) => r[0]),
      ),
    hasApproval: (id: string) =>
      sql`SELECT id FROM interaction_requests WHERE id=${id}`.pipe(Effect.map((rows) => rows.length > 0)),
    claimExecution: (id: string, source: ExecutionSource, tool: string, fingerprint: string, binding?: string) =>
      sql`INSERT INTO connector_executions(id,account_id,owner_user_id,thread_id,bot_id,tool,fingerprint,status)
      SELECT ${id},${source.accountId},${source.userId},${source.threadId ?? null},${source.botId ?? null},${tool},${fingerprint},'running'
      WHERE (CAST(${binding ?? null} AS TEXT) IS NULL AND NOT EXISTS (SELECT 1 FROM interaction_requests WHERE id=${id}))
        OR EXISTS (SELECT 1 FROM interaction_requests
        WHERE id=${id} AND thread_id=${source.threadId ?? null} AND turn_id=${source.turnId ?? null}
        AND kind='permission' AND status='allowed' AND connector_fingerprint=${binding ?? null})
      ON CONFLICT(id) DO NOTHING RETURNING id`.pipe(Effect.map((r) => r.length > 0)),
    finishExecution: (id: string, source: ExecutionSource, tool: string, result: JsonValue, isError: boolean) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE connector_executions SET status=${isError ? "error" : "completed"},result=${JSON.stringify(result)},finished_at=${databaseNow(sql)} WHERE id=${id}`;
          yield* sql`UPDATE connector_accounts SET last_used_at=${databaseNow(sql)} WHERE id=${source.accountId}`;
          yield* audit(source, tool, isError ? "error" : "completed");
        }),
      ),
  };
}
