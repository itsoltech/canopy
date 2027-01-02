import type { JsonObject } from "@canopy/domain";
import { encryptSecret } from "@canopy/db/secrets";
import { Effect, Schema } from "effect";
import { activeIssuer, opaqueValue, type Database } from "../store-records.ts";
import { ToolInputError } from "../tools-definition.ts";
import { checkAuth, expiry, type CreateInput, type UpdateInput } from "./inputs.ts";

export interface Grant {
  issuer: string;
  grantId: string;
}

export interface GrantScope {
  ownerId: string;
  now: number;
  grant?: Grant;
}

export interface Destination {
  id: string;
  grant_id: string | null;
  active: number;
  grant_expires_at: number | null;
  auth_type: NonNullable<CreateInput["authType"]>;
  signature_header: string;
  url_encrypted: Uint8Array;
  secret_encrypted: Uint8Array | null;
  expires_at: string | null;
}

interface Subscription extends Destination {
  name: string;
  url_origin: string;
  enabled: number;
  events: string;
  filters: string;
  one_shot: number;
  created_by: string;
  created_at: string;
  updated_at: string;
  receipt: string | null;
}

const decodeEvents = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.mutable(Schema.Array(Schema.String))));
const decodeObject = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject));

function metadata(row: Subscription): JsonObject {
  return {
    id: row.id,
    name: row.name,
    urlOrigin: row.url_origin,
    enabled: !!row.enabled,
    events: decodeEvents(row.events),
    filters: decodeObject(row.filters),
    authType: row.auth_type,
    signatureHeader: row.signature_header,
    oneShot: !!row.one_shot,
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    createdViaMcp: row.grant_id !== null,
    mcpActive: row.grant_id !== null && !!row.active,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    recentDelivery: row.receipt ? decodeObject(row.receipt) : null,
  };
}

export function requireGrant(sql: Database, scope: GrantScope) {
  return Effect.gen(function* () {
    const grant = scope.grant;

    if (!grant) return scope.ownerId;

    const [row] = yield* sql<{ client_id: string }>`SELECT client_id FROM external_mcp_grants
      WHERE owner_user_id=${scope.ownerId} AND issuer=${grant.issuer} AND grant_id=${grant.grantId}
      AND expires_at>${scope.now} AND ${activeIssuer(sql, { ownerId: scope.ownerId, issuer: grant.issuer })}`;

    if (!row) throw new ToolInputError("This authorization is no longer active.");

    return row.client_id;
  });
}

function subscriptions(sql: Database, scope: GrantScope, id?: string) {
  return sql<Subscription>`SELECT w.*,(SELECT json_object('id',d.id,'event',d.event,'timestamp',d.timestamp,
    'statusCode',d.status_code,'attemptCount',d.attempt_count,'latencyMs',d.latency_ms,'error',d.error)
    FROM external_mcp_deliveries d WHERE d.webhook_id=w.id AND d.next_attempt_ms IS NULL ORDER BY seq DESC LIMIT 1) AS receipt
    FROM external_mcp_webhook_routes w WHERE w.owner_user_id=${scope.ownerId}
    ${scope.grant ? sql`AND w.issuer=${scope.grant.issuer} AND w.grant_id=${scope.grant.grantId}` : sql``} ${id !== undefined ? sql`AND w.id=${id}` : sql``} ORDER BY created_at,id`;
}

export function subscription(sql: Database, scope: GrantScope, id: string) {
  return Effect.map(subscriptions(sql, scope, id), ([row]) => {
    if (!row) throw new ToolInputError("No webhook with that ID belongs to this authorization.");

    return row;
  });
}

export function listSubscriptions(sql: Database, scope: GrantScope) {
  return Effect.map(subscriptions(sql, scope), (rows) => ({ webhooks: rows.map(metadata) }));
}

export function createSubscription(
  sql: Database,
  scope: GrantScope,
  key: Buffer,
  clientId: string,
  input: CreateInput,
) {
  return Effect.gen(function* () {
    const auth = input.authType ?? "hmac_sha256";
    checkAuth(auth, input.secret, input.signatureHeader);
    const id = crypto.randomUUID();
    const generated = auth !== "none" && !input.secret ? opaqueValue() : undefined;
    const secret = generated ?? input.secret;
    const now = new Date(scope.now);

    const [added] = yield* sql`INSERT INTO external_mcp_webhooks
      (id,owner_user_id,issuer,grant_id,created_by,name,url_origin,url_encrypted,enabled,events,filters,
       auth_type,secret_encrypted,signature_header,one_shot,expires_at,created_at,updated_at)
      SELECT ${id},${scope.ownerId},${scope.grant?.issuer ?? null},${scope.grant?.grantId ?? null},${clientId},${input.name},
        ${new URL(input.url).origin},${encryptSecret(key, input.url)},${Number(input.enabled ?? true)},
        ${JSON.stringify(input.events)},${JSON.stringify(input.filters ?? {})},${auth},
        ${secret ? encryptSecret(key, secret) : null},${input.signatureHeader ?? "X-Canopy-Signature"},
        ${Number(input.oneShot ?? false)},${expiry(input.expiresAt)},${now},${now}
      WHERE (SELECT count(*) FROM external_mcp_webhooks WHERE owner_user_id=${scope.ownerId})<64 RETURNING id`;

    if (!added) throw new ToolInputError("The gateway already has 64 webhooks. Delete an unused webhook first.");

    return { webhook: metadata(yield* subscription(sql, scope, id)), ...(generated && { secret: generated }) };
  });
}

export function updateSubscription(sql: Database, scope: GrantScope, key: Buffer, input: UpdateInput) {
  return Effect.gen(function* () {
    const old = yield* subscription(sql, scope, input.webhookId);
    const auth = input.authType ?? old.auth_type;
    checkAuth(auth, input.secret, input.signatureHeader);
    const changed = auth !== old.auth_type;
    const generated = changed && auth !== "none" && !input.secret ? opaqueValue() : undefined;
    const secret = generated ?? input.secret;

    if (!changed && auth === "bearer" && input.url && !secret)
      throw new ToolInputError("Supply the bearer token for the new URL.");
    yield* sql`UPDATE external_mcp_webhooks SET name=${input.name ?? old.name},
      url_origin=${input.url ? new URL(input.url).origin : old.url_origin},
      url_encrypted=${input.url ? encryptSecret(key, input.url) : old.url_encrypted},
      auth_type=${auth}, signature_header=${input.signatureHeader ?? (changed ? "X-Canopy-Signature" : old.signature_header)},
      secret_encrypted=${secret ? encryptSecret(key, secret) : changed ? null : old.secret_encrypted},
      enabled=${Number(input.enabled ?? old.enabled)},events=${input.events ? JSON.stringify(input.events) : old.events},
      filters=${input.filters ? JSON.stringify(input.filters) : old.filters},one_shot=${Number(input.oneShot ?? old.one_shot)},
      expires_at=${input.expiresAt === undefined ? old.expires_at : expiry(input.expiresAt)},updated_at=${new Date(scope.now)}
      WHERE id=${old.id} AND owner_user_id=${scope.ownerId}`;

    // A queued snapshot must never go to a different receiver or outlive a narrower subscription.
    const cancel = Boolean(
      changed ||
      input.signatureHeader ||
      input.url ||
      input.secret ||
      input.filters ||
      input.events ||
      input.enabled === false ||
      input.expiresAt !== undefined,
    );

    if (cancel) yield* discardPending(sql, old.id);

    const webhook = metadata(yield* subscription(sql, scope, old.id));

    return { cancel, result: { webhook, ...(generated && { secret: generated }) } };
  });
}

export function discardPending(sql: Database, webhookId: string) {
  return sql`DELETE FROM external_mcp_deliveries WHERE webhook_id=${webhookId} AND next_attempt_ms IS NOT NULL`;
}

export function deleteSubscription(sql: Database, scope: GrantScope, id: string) {
  return Effect.gen(function* () {
    yield* subscription(sql, scope, id);
    yield* sql`DELETE FROM external_mcp_webhooks WHERE id=${id} AND owner_user_id=${scope.ownerId}`;

    return { ok: true };
  });
}
