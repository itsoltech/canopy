import { Effect, Schema } from "effect";
import {
  activeIssuer,
  clearGrantsAndAuthorizations,
  CLIENT_IDLE_TTL,
  MAX_CLIENTS,
  opaqueValue,
  pruneAuthorizations,
  pruneGrants,
  pruneTokens,
  UNUSED_REGISTRATION_GRACE,
} from "./store-records.ts";
import type { ClientScope, Database, ExternalMcpClient, ExternalMcpSettings, TimedScope } from "./store-records.ts";

export interface Registration extends TimedScope {
  redirectUris: readonly string[];
  clientName?: string | null;
}

interface ClientRow {
  client_id: string;
  redirect_uris: string;
  client_name: string | null;
  created_at: number;
}

interface SettingsRow {
  enabled: number;
  origin: string;
  port: number;
  exposure: NonNullable<ExternalMcpSettings["exposure"]>;
  listen_host: string;
  port_automatic: number;
  proxy_origin: string;
  tailscale_port: number;
  tailscale_origin: string;
  serve_port: number | null;
  serve_host: string | null;
  serve_target: string | null;
}

const decodeRedirectUris = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));

const clientView = (row: ClientRow): ExternalMcpClient => ({
  clientId: row.client_id,
  redirectUris: decodeRedirectUris(row.redirect_uris),
  clientName: row.client_name,
  createdAt: row.created_at,
});

export function readSettings(sql: Database, ownerId: string) {
  return Effect.gen(function* () {
    const [row] = yield* sql<SettingsRow>`
      SELECT enabled,origin,port,exposure,listen_host,port_automatic,proxy_origin,tailscale_port,tailscale_origin,
        serve_port,serve_host,serve_target FROM external_mcp_settings WHERE owner_user_id=${ownerId}`;

    if (!row) return undefined;

    return {
      enabled: row.enabled === 1,
      origin: row.origin,
      port: row.port,
      exposure: row.exposure,
      listenHost: row.listen_host,
      portAutomatic: row.port_automatic === 1,
      proxyOrigin: row.proxy_origin,
      tailscalePort: row.tailscale_port,
      tailscaleOrigin: row.tailscale_origin,
      serve:
        row.serve_port === null || row.serve_host === null || row.serve_target === null
          ? null
          : { port: row.serve_port, host: row.serve_host, target: row.serve_target },
    };
  });
}

export function writeSettings(sql: Database, ownerId: string, settings: ExternalMcpSettings) {
  return Effect.gen(function* () {
    const previous = yield* readSettings(sql, ownerId);

    if (previous && previous.origin !== settings.origin)
      yield* clearGrantsAndAuthorizations(sql, { ownerId, issuer: previous.origin });

    const {
      enabled,
      origin,
      port,
      exposure = "proxy",
      listenHost = "",
      portAutomatic = false,
      proxyOrigin = exposure === "proxy" ? origin : "",
      tailscalePort = 0,
      tailscaleOrigin = "",
      serve,
    } = settings;

    yield* sql`INSERT INTO external_mcp_settings
      (owner_user_id,enabled,origin,port,exposure,listen_host,port_automatic,proxy_origin,tailscale_port,tailscale_origin,
        serve_port,serve_host,serve_target)
      VALUES(${ownerId},${Number(enabled)},${origin},${port},${exposure},${listenHost},${Number(portAutomatic)},
        ${proxyOrigin},${tailscalePort},${tailscaleOrigin},${serve?.port ?? null},${serve?.host ?? null},${serve?.target ?? null})
      ON CONFLICT (owner_user_id) DO UPDATE SET enabled=excluded.enabled,origin=excluded.origin,port=excluded.port,
        exposure=excluded.exposure,listen_host=excluded.listen_host,port_automatic=excluded.port_automatic,
        proxy_origin=excluded.proxy_origin,tailscale_port=excluded.tailscale_port,tailscale_origin=excluded.tailscale_origin,
        serve_port=excluded.serve_port,serve_host=excluded.serve_host,serve_target=excluded.serve_target`;
  });
}

export function registerClient(sql: Database, input: Registration) {
  return Effect.gen(function* () {
    const { ownerId, issuer, now, redirectUris, clientName } = input;

    yield* pruneAuthorizations(sql, input);
    yield* pruneGrants(sql, input);
    yield* pruneTokens(sql, input);

    const unused = sql`NOT EXISTS (SELECT 1 FROM external_mcp_authorizations a
        WHERE a.owner_user_id=c.owner_user_id AND a.issuer=c.issuer AND a.client_id=c.client_id)
      AND NOT EXISTS (SELECT 1 FROM external_mcp_grants g
        WHERE g.owner_user_id=c.owner_user_id AND g.issuer=c.issuer AND g.client_id=c.client_id)`;

    yield* sql`DELETE FROM external_mcp_clients AS c
      WHERE c.owner_user_id=${ownerId} AND c.issuer=${issuer} AND c.last_used_at<=${now - CLIENT_IDLE_TTL}
        AND ${unused}`;

    const [capacity] = yield* sql<{ full: number }>`SELECT count(*)>=${MAX_CLIENTS} AS full
      FROM external_mcp_clients WHERE owner_user_id=${ownerId} AND issuer=${issuer}`;

    if (capacity?.full) {
      // Give a newly registered client time to begin consent. Never evict a client with active state.
      const evicted = yield* sql`DELETE FROM external_mcp_clients
        WHERE owner_user_id=${ownerId} AND issuer=${issuer} AND client_id=(
          SELECT c.client_id FROM external_mcp_clients c
          WHERE c.owner_user_id=${ownerId} AND c.issuer=${issuer} AND c.has_granted=0
            AND c.last_used_at<=${now - UNUSED_REGISTRATION_GRACE} AND ${unused}
          ORDER BY c.last_used_at,c.client_id LIMIT 1
        )
        RETURNING client_id`;

      if (!evicted.length) return null;
    }

    const [row] = yield* sql<ClientRow>`INSERT INTO external_mcp_clients
      (owner_user_id,issuer,client_id,redirect_uris,client_name,created_at,last_used_at)
      VALUES (${ownerId},${issuer},${opaqueValue()},${JSON.stringify(redirectUris)},${clientName ?? null},${now},${now})
      RETURNING client_id,redirect_uris,client_name,created_at`;

    return row ? clientView(row) : null;
  });
}

export function getClient(sql: Database, input: ClientScope) {
  return Effect.gen(function* () {
    const { ownerId, issuer, clientId } = input;

    const [row] = yield* sql<ClientRow>`SELECT client_id,redirect_uris,client_name,created_at
      FROM external_mcp_clients WHERE owner_user_id=${ownerId} AND issuer=${issuer}
        AND client_id=${clientId} AND ${activeIssuer(sql, input)}`;

    return row ? clientView(row) : null;
  });
}

export function touchClient(
  sql: Database,
  { ownerId, issuer, clientId, now }: ClientScope & TimedScope,
  granted = false,
) {
  return sql`UPDATE external_mcp_clients SET last_used_at=max(last_used_at,${now}),has_granted=max(has_granted,${Number(granted)})
    WHERE owner_user_id=${ownerId} AND issuer=${issuer} AND client_id=${clientId}`;
}
