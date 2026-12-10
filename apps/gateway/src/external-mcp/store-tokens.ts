import { Effect } from "effect";
import { touchClient } from "./store-clients.ts";
import { ACCESS_TTL, GRANT_TTL, activeIssuer, digest, opaqueValue, pruneTokens, pruneGrants } from "./store-records.ts";
import type { ClientScope, Database, ExternalMcpGrant, ExternalMcpTokens, TimedScope } from "./store-records.ts";

const MAX_GRANTS = 128;
const MAX_LIVE_REFRESH_RECORDS = 8192;

export interface CodeExchange extends ClientScope, TimedScope {
  redirectUri: string;
  code: string;
  codeChallenge: string;
  resource: string;
}

export interface RefreshRequest extends ClientScope, TimedScope {
  refreshToken: string;
  resource: string;
}

export interface AccessRequest extends TimedScope {
  accessToken: string;
  resource: string;
}

export interface TokenRevocation extends ClientScope, TimedScope {
  token: string;
}

export interface GrantRevocation extends TimedScope {
  grantId: string;
}

interface GrantRow {
  grant_id: string;
  client_id: string;
  client_name: string | null;
  redirect_uri: string;
  scope: string;
  resource: string;
  created_at: number;
  expires_at: number;
}

const grantView = (row: GrantRow): ExternalMcpGrant => ({
  grantId: row.grant_id,
  clientId: row.client_id,
  clientName: row.client_name,
  redirectUri: row.redirect_uri,
  scope: row.scope,
  resource: row.resource,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
});

function issueTokens(
  sql: Database,
  { ownerId, issuer, now }: TimedScope,
  { grantId, scope, expiresAt }: { grantId: string; scope: string; expiresAt: number },
) {
  return Effect.gen(function* () {
    const accessToken = opaqueValue();
    const refreshToken = opaqueValue();
    const accessExpiry = Math.min(now + ACCESS_TTL, expiresAt);
    yield* sql`INSERT INTO external_mcp_tokens(owner_user_id,issuer,digest,grant_id,kind,expires_at)
      VALUES (${ownerId},${issuer},${digest(accessToken)},${grantId},'access',${accessExpiry}),
             (${ownerId},${issuer},${digest(refreshToken)},${grantId},'refresh',${expiresAt})`;

    const tokens: ExternalMcpTokens = {
      accessToken,
      refreshToken,
      expiresIn: Math.floor((accessExpiry - now) / 1000),
      scope,
    };

    return tokens;
  });
}

export function exchangeCode(sql: Database, input: CodeExchange) {
  return Effect.gen(function* () {
    const { ownerId, issuer, clientId, code, redirectUri, codeChallenge, resource, now } = input;

    const [claimed] = yield* sql<{ scope: string }>`DELETE FROM external_mcp_authorizations
      WHERE owner_user_id=${ownerId} AND issuer=${issuer} AND code_digest=${digest(code)}
        AND status='code' AND expires_at>${now} AND client_id=${clientId} AND redirect_uri=${redirectUri}
        AND code_challenge=${codeChallenge} AND resource=${resource}
        AND (SELECT count(*) FROM external_mcp_grants
          WHERE owner_user_id=${ownerId} AND issuer=${issuer} AND expires_at>${now})<${MAX_GRANTS}
      RETURNING scope`;

    if (!claimed) return null;
    const grantId = opaqueValue();
    const expiresAt = now + GRANT_TTL;
    yield* pruneGrants(sql, input);
    yield* pruneTokens(sql, input);
    yield* sql`INSERT INTO external_mcp_grants
      (owner_user_id,issuer,grant_id,client_id,redirect_uri,scope,resource,created_at,expires_at)
      VALUES (${ownerId},${issuer},${grantId},${clientId},${redirectUri},${claimed.scope},${resource},${now},${expiresAt})`;
    yield* touchClient(sql, input, true);

    return yield* issueTokens(sql, input, { grantId, scope: claimed.scope, expiresAt });
  });
}

export function refreshTokens(sql: Database, input: RefreshRequest) {
  return Effect.gen(function* () {
    const { ownerId, issuer, clientId, refreshToken, resource, now } = input;
    const refreshDigest = digest(refreshToken);

    const [grant] = yield* sql<{
      grant_id: string;
      scope: string;
      used_at: number | null;
      expires_at: number;
    }>`SELECT g.grant_id,g.scope,g.expires_at,t.used_at FROM external_mcp_tokens t
      JOIN external_mcp_grants g USING (owner_user_id,issuer,grant_id)
      WHERE t.owner_user_id=${ownerId} AND t.issuer=${issuer} AND t.digest=${refreshDigest}
        AND t.kind='refresh' AND t.expires_at>${now} AND g.expires_at>${now}
        AND g.client_id=${clientId} AND g.resource=${resource}`;

    if (!grant) return null;
    const grantId = grant.grant_id;

    // Keep consumed refresh digests through their own expiry so replay can revoke the active family.
    if (grant.used_at !== null) {
      yield* revokeGrant(sql, { ...input, grantId });

      return null;
    }

    yield* pruneTokens(sql, input);

    const [capacity] = yield* sql<{ full: number }>`SELECT count(*)>=${MAX_LIVE_REFRESH_RECORDS} AS full
      FROM external_mcp_tokens WHERE owner_user_id=${ownerId} AND issuer=${issuer}
        AND grant_id=${grantId} AND kind='refresh'`;

    if (capacity?.full) return null;
    const expiresAt = Math.max(grant.expires_at, now + GRANT_TTL);
    yield* sql`UPDATE external_mcp_tokens SET used_at=${now}
      WHERE owner_user_id=${ownerId} AND issuer=${issuer} AND digest=${refreshDigest}`;
    yield* sql`UPDATE external_mcp_grants SET expires_at=${expiresAt}
      WHERE owner_user_id=${ownerId} AND issuer=${issuer} AND grant_id=${grantId}`;
    yield* touchClient(sql, input);

    return yield* issueTokens(sql, input, { grantId, scope: grant.scope, expiresAt });
  });
}

export function verifyAccessToken(sql: Database, input: AccessRequest) {
  return Effect.gen(function* () {
    const { ownerId, issuer, accessToken, resource, now } = input;

    const [row] = yield* sql<GrantRow>`SELECT g.*,c.client_name FROM external_mcp_tokens t
      JOIN external_mcp_grants g USING (owner_user_id,issuer,grant_id)
      JOIN external_mcp_clients c USING (owner_user_id,issuer,client_id)
      WHERE t.owner_user_id=${ownerId} AND t.issuer=${issuer} AND t.digest=${digest(accessToken)}
        AND t.kind='access' AND t.expires_at>${now} AND g.expires_at>${now} AND g.resource=${resource}
        AND ${activeIssuer(sql, input)}`;

    return row ? grantView(row) : null;
  });
}

export function listGrants(sql: Database, { ownerId, issuer, now }: TimedScope) {
  return Effect.map(
    sql<GrantRow>`SELECT g.*,c.client_name FROM external_mcp_grants g
      JOIN external_mcp_clients c USING (owner_user_id,issuer,client_id)
      WHERE g.owner_user_id=${ownerId} AND g.issuer=${issuer} AND g.expires_at>${now}
      ORDER BY g.created_at DESC,g.grant_id`,
    (rows) => rows.map(grantView),
  );
}

export function revokeGrant(sql: Database, { ownerId, issuer, grantId, now }: GrantRevocation) {
  return Effect.map(
    sql`DELETE FROM external_mcp_grants WHERE owner_user_id=${ownerId} AND issuer=${issuer}
      AND grant_id=${grantId} AND expires_at>${now} RETURNING grant_id`,
    (rows) => rows.length > 0,
  );
}

export function revokeToken(sql: Database, { ownerId, issuer, clientId, token, now }: TokenRevocation) {
  return Effect.asVoid(sql`DELETE FROM external_mcp_grants
    WHERE owner_user_id=${ownerId} AND issuer=${issuer} AND client_id=${clientId} AND expires_at>${now}
      AND grant_id=(SELECT grant_id FROM external_mcp_tokens
        WHERE owner_user_id=${ownerId} AND issuer=${issuer} AND digest=${digest(token)} AND expires_at>${now})`);
}
