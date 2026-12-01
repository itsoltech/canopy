import { databaseNow, rowLock } from "../store/storage-sql.ts";
import { connectors } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { connectorTransaction } from "../config-sync/connector-records.ts";
import { encryptSecret } from "../store/secrets.ts";
import { connectorType, connectorUrl, oauthRedirectUrl } from "./catalog.ts";
import { checked, fail, type RegisteredApp } from "./records.ts";
import type { ConnectorBase } from "./accounts.ts";

/** Registered clients are shared secrets; the redirect they were registered with travels with them. */
export function connectorApps(sql: SqlClient.SqlClient, base: ConnectorBase, key: Buffer) {
  return {
    app: (user: string, type: string) =>
      sql<{ credentials: Uint8Array }>`SELECT credentials FROM connector_oauth_apps
        WHERE owner_user_id=${user} AND connector_type=${type}`.pipe(
        Effect.map((r) => (r[0] ? base.opened<RegisteredApp>(r[0].credentials) : undefined)),
      ),
    appTypes: (user: string) =>
      sql<{
        connector_type: string;
      }>`SELECT connector_type FROM connector_oauth_apps WHERE owner_user_id=${user}`.pipe(
        Effect.map((r) => r.map((v) => v.connector_type)),
      ),
    saveApp: (user: string, request: connectors.SaveConnectorOAuthAppRequest) =>
      connectorTransaction(
        sql,
        key,
        Effect.gen(function* () {
          if (
            !connectorType(request.connectorType) ||
            !request.clientId ||
            request.clientId.length > 2000 ||
            request.clientSecret.length > 32_000
          )
            return yield* fail("A connector type and OAuth client ID are required");
          const issuer = yield* checked(() => connectorUrl(request.issuer));
          const fixed = connectorType(request.connectorType)?.authMethods.some((m) => m.oauthAppRequired);

          const client: RegisteredApp = {
            client_id: request.clientId,
            client_secret: request.clientSecret || undefined,
            issuer,
            ...(fixed && { redirect_uri: oauthRedirectUrl() }),
          };

          if (request.connectorType === "slack") {
            const old = (yield* sql<{
              credentials: Uint8Array;
              client_id: string | null;
            }>`SELECT credentials,client_id FROM connector_oauth_apps
              WHERE owner_user_id=${user} AND connector_type='slack' ${rowLock(sql)}`)[0];

            const previous = old ? base.opened<RegisteredApp>(old.credentials) : undefined;

            if (previous && !old?.client_id)
              yield* sql`UPDATE connector_oauth_apps SET client_id=${previous.client_id}
                WHERE owner_user_id=${user} AND connector_type='slack'`;
          }

          yield* sql`INSERT INTO connector_oauth_apps(owner_user_id,connector_type,credentials,client_id)
          VALUES (${user},${request.connectorType},${encryptSecret(key, JSON.stringify(client))},${client.client_id})
          ON CONFLICT(owner_user_id,connector_type) DO UPDATE SET credentials=EXCLUDED.credentials,client_id=EXCLUDED.client_id,updated_at=${databaseNow(sql)}`;
        }),
      ),
  };
}
