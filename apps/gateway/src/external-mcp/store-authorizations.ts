import { Effect } from "effect";
import type { Statement } from "effect/sql";
import { touchClient } from "./store-clients.ts";
import { AUTHORIZATION_TTL, CODE_TTL, digest, opaqueValue, pruneAuthorizations } from "./store-records.ts";
import type {
  AuthorizationScope,
  ClientScope,
  Database,
  ExternalMcpAuthorization,
  TimedScope,
} from "./store-records.ts";

const MAX_AUTHORIZATIONS = 128;
const MAX_CLIENT_AUTHORIZATIONS = 8;

export interface AuthorizationRequest extends TimedScope, ClientScope {
  redirectUri: string;
  state?: string | null;
  codeChallenge: string;
  browserBinding: string;
  scope: string;
  resource: string;
}

export interface AuthorizationContinuation extends AuthorizationScope {
  browserBinding: string;
}

interface AuthorizationRow {
  authorization_id: string;
  client_id: string;
  client_name: string | null;
  redirect_uri: string;
  state: string | null;
  code_challenge: string;
  scope: string;
  resource: string;
  expires_at: number;
}

const authorizationView = (row: AuthorizationRow): ExternalMcpAuthorization => ({
  authorizationId: row.authorization_id,
  clientId: row.client_id,
  clientName: row.client_name,
  redirectUri: row.redirect_uri,
  state: row.state,
  codeChallenge: row.code_challenge,
  scope: row.scope,
  resource: row.resource,
  expiresAt: row.expires_at,
});

function readAuthorizations(sql: Database, { ownerId, issuer, now }: TimedScope, match: Statement.Fragment) {
  return sql<AuthorizationRow>`SELECT a.*,c.client_name FROM external_mcp_authorizations a
    JOIN external_mcp_clients c USING (owner_user_id,issuer,client_id)
    WHERE a.owner_user_id=${ownerId} AND a.issuer=${issuer} AND a.expires_at>${now} AND ${match}
    ORDER BY a.expires_at,a.authorization_id`;
}

export function getPendingAuthorization(sql: Database, input: AuthorizationScope) {
  return Effect.gen(function* () {
    const [row] = yield* readAuthorizations(
      sql,
      input,
      sql`a.authorization_id=${input.authorizationId} AND a.status='pending'`,
    );

    return row ? authorizationView(row) : null;
  });
}

export function listPendingAuthorizations(sql: Database, input: TimedScope) {
  return Effect.map(readAuthorizations(sql, input, sql`a.status='pending'`), (rows) => rows.map(authorizationView));
}

export function createAuthorization(sql: Database, input: AuthorizationRequest) {
  return Effect.gen(function* () {
    const { ownerId, issuer, clientId, redirectUri, state, codeChallenge, browserBinding, scope, resource, now } =
      input;

    // The listener has exactly one resource. Keep it and the exact registered redirect with the consent.
    if (resource !== `${issuer}/mcp` || scope !== "canopy:control") return null;
    yield* pruneAuthorizations(sql, input);
    const authorizationId = opaqueValue();

    const rows = yield* sql`INSERT INTO external_mcp_authorizations
      (owner_user_id,issuer,authorization_id,client_id,redirect_uri,state,code_challenge,browser_binding,scope,resource,expires_at)
      SELECT c.owner_user_id,c.issuer,${authorizationId},c.client_id,${redirectUri},${state ?? null},${codeChallenge},
        ${browserBinding},${scope},${resource},${now + AUTHORIZATION_TTL}
      FROM external_mcp_clients c
      WHERE c.owner_user_id=${ownerId} AND c.issuer=${issuer} AND c.client_id=${clientId}
        AND EXISTS (SELECT 1 FROM json_each(c.redirect_uris) r WHERE r.type='text' AND r.value=${redirectUri})
        AND (SELECT count(*) FROM external_mcp_authorizations a
          WHERE a.owner_user_id=c.owner_user_id AND a.issuer=c.issuer)<${MAX_AUTHORIZATIONS}
        AND (SELECT count(*) FROM external_mcp_authorizations a
          WHERE a.owner_user_id=c.owner_user_id AND a.issuer=c.issuer AND a.client_id=c.client_id)<${MAX_CLIENT_AUTHORIZATIONS}
      RETURNING authorization_id`;

    if (!rows.length) return null;
    yield* touchClient(sql, input);

    return yield* getPendingAuthorization(sql, { ...input, authorizationId });
  });
}

export function approveAuthorization(sql: Database, input: AuthorizationScope) {
  return Effect.gen(function* () {
    const { ownerId, issuer, authorizationId, now } = input;

    const changed = yield* sql`UPDATE external_mcp_authorizations SET status='approved'
      WHERE owner_user_id=${ownerId} AND issuer=${issuer} AND authorization_id=${authorizationId}
        AND status='pending' AND expires_at>${now}
      RETURNING authorization_id`;

    if (!changed.length) return null;
    const [row] = yield* readAuthorizations(sql, input, sql`a.authorization_id=${authorizationId}`);

    return row ? authorizationView(row) : null;
  });
}

export function rejectAuthorization(sql: Database, { ownerId, issuer, authorizationId, now }: AuthorizationScope) {
  return Effect.map(
    sql`DELETE FROM external_mcp_authorizations
      WHERE owner_user_id=${ownerId} AND issuer=${issuer} AND authorization_id=${authorizationId}
        AND status='pending' AND expires_at>${now}
      RETURNING authorization_id`,
    (rows) => rows.length > 0,
  );
}

export function continueAuthorization(sql: Database, input: AuthorizationContinuation) {
  return Effect.gen(function* () {
    const { ownerId, issuer, authorizationId, browserBinding, now } = input;
    const code = opaqueValue();

    const changed = yield* sql`UPDATE external_mcp_authorizations
      SET status='code',code_digest=${digest(code)},expires_at=${now + CODE_TTL}
      WHERE owner_user_id=${ownerId} AND issuer=${issuer} AND authorization_id=${authorizationId}
        AND status='approved' AND browser_binding=${browserBinding} AND expires_at>${now}
      RETURNING authorization_id`;

    if (!changed.length) return null;
    const [row] = yield* readAuthorizations(sql, input, sql`a.authorization_id=${authorizationId}`);

    return row ? { authorization: authorizationView(row), code } : null;
  });
}
