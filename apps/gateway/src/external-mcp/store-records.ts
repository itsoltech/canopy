import { createHash, randomBytes } from "node:crypto";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { ServeEntry } from "../network/tailscale/serve.ts";

export type Database = SqlClient.SqlClient;

export interface OwnerIssuer {
  ownerId: string;
  issuer: string;
}

export interface TimedScope extends OwnerIssuer {
  now: number;
}

export interface ClientScope extends OwnerIssuer {
  clientId: string;
}

export interface AuthorizationScope extends TimedScope {
  authorizationId: string;
}

export interface ExternalMcpClient {
  clientId: string;
  redirectUris: readonly string[];
  clientName: string | null;
  createdAt: number;
}

export interface ExternalMcpAuthorization {
  authorizationId: string;
  clientId: string;
  clientName: string | null;
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
  scope: string;
  resource: string;
  expiresAt: number;
}

export interface ExternalMcpGrant {
  grantId: string;
  clientId: string;
  clientName: string | null;
  redirectUri: string;
  scope: string;
  resource: string;
  createdAt: number;
  expiresAt: number;
}

export interface ExternalMcpTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  scope: string;
}

export interface ExternalMcpSettings {
  enabled: boolean;
  /** Effective OAuth issuer. Changing it revokes grants and pending authorizations. */
  origin: string;
  /** The current or last local listener port, including in automatic mode. */
  port: number;
  exposure?: "proxy" | "tailscale";
  listenHost?: string;
  portAutomatic?: boolean;
  proxyOrigin?: string;
  /** Tailscale HTTPS port selection, with zero for automatic selection. */
  tailscalePort?: number;
  tailscaleOrigin?: string;
  serve?: ServeEntry | null;
}

export const MAX_CLIENTS = 128;
export const AUTHORIZATION_TTL = 10 * 60_000;
export const CODE_TTL = 10 * 60_000;
export const ACCESS_TTL = 60 * 60_000;
export const GRANT_TTL = 30 * 24 * 60 * 60_000;
export const CLIENT_IDLE_TTL = 30 * 24 * 60 * 60_000;
export const UNUSED_REGISTRATION_GRACE = 5 * 60_000;

export const opaqueValue = () => randomBytes(32).toString("base64url");
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export function activeIssuer(sql: Database, { ownerId, issuer }: OwnerIssuer) {
  return sql`EXISTS (
    SELECT 1 FROM external_mcp_settings s JOIN users u ON u.id=s.owner_user_id
    WHERE s.owner_user_id=${ownerId} AND s.origin=${issuer} AND s.enabled=1 AND u.disabled_at IS NULL
  )`;
}

export function clearGrantsAndAuthorizations(sql: Database, { ownerId, issuer }: OwnerIssuer) {
  return Effect.gen(function* () {
    yield* sql`DELETE FROM external_mcp_authorizations WHERE owner_user_id=${ownerId} AND issuer=${issuer}`;
    yield* sql`DELETE FROM external_mcp_grants WHERE owner_user_id=${ownerId} AND issuer=${issuer}`;
  });
}

export function pruneAuthorizations(sql: Database, { ownerId, issuer, now }: TimedScope) {
  return sql`DELETE FROM external_mcp_authorizations
    WHERE owner_user_id=${ownerId} AND issuer=${issuer} AND expires_at<=${now}`;
}

export function pruneGrants(sql: Database, { ownerId, issuer, now }: TimedScope) {
  return sql`DELETE FROM external_mcp_grants WHERE owner_user_id=${ownerId} AND issuer=${issuer} AND expires_at<=${now}`;
}

export function pruneTokens(sql: Database, { ownerId, issuer, now }: TimedScope) {
  return sql`DELETE FROM external_mcp_tokens
    WHERE owner_user_id=${ownerId} AND issuer=${issuer} AND expires_at<=${now}`;
}
