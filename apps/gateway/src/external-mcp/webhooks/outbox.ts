import { decryptSecret, encryptSecret } from "@canopy/db/secrets";
import { Effect } from "effect";
import type { Database } from "../store-records.ts";
import { webhookPayload, webhookThreadVisible } from "./payload.ts";
import { discardPending, type Destination } from "./subscriptions.ts";

interface Delivery extends Destination {
  delivery_id: string;
  event: string;
  timestamp: string;
  thread_id: string;
  turn_id: string | null;
  interaction_id: string | null;
  archive_seq: string | null;
  body_encrypted: Uint8Array | null;
  attempt_count: number;
  authorized: number;
}

export type Attempt = {
  statusCode: number | null;
  latencyMs: number;
  error: string | null;
};

export function heads(sql: Database, ownerId: string) {
  // At most one outstanding request per subscription, including while its head is backing off.
  return sql<{ id: string; webhook_id: string; next_attempt_ms: number }>`SELECT d.id,d.webhook_id,d.next_attempt_ms
    FROM external_mcp_webhooks w JOIN external_mcp_deliveries d ON d.seq=(
      SELECT seq FROM external_mcp_deliveries WHERE webhook_id=w.id AND next_attempt_ms IS NOT NULL ORDER BY seq LIMIT 1)
    WHERE w.owner_user_id=${ownerId} ORDER BY d.seq`;
}

export function prepare(sql: Database, ownerId: string, key: Buffer, id: string, now: number) {
  return Effect.gen(function* () {
    const [row] = yield* sql<Delivery>`SELECT w.*,d.id AS delivery_id,d.event,d.timestamp,d.thread_id,d.turn_id,
      d.interaction_id,CAST(d.archive_seq AS TEXT) AS archive_seq,d.body_encrypted,d.attempt_count,
      (w.enabled AND (w.expires_at IS NULL OR w.expires_at>${new Date(now)})
        AND w.active AND (w.grant_expires_at IS NULL OR w.grant_expires_at>${now})
        AND EXISTS (SELECT 1 FROM external_mcp_webhook_matches m WHERE m.webhook_id=w.id AND m.thread_id=d.thread_id)
        AND ${webhookThreadVisible(sql, ownerId, sql`d.thread_id`)}) AS authorized
      FROM external_mcp_deliveries d JOIN external_mcp_webhook_routes w ON w.id=d.webhook_id
      WHERE d.id=${id} AND w.owner_user_id=${ownerId} AND d.next_attempt_ms<=${now}`;

    if (!row) return;

    const body = !row.authorized
      ? undefined
      : row.body_encrypted
        ? decryptSecret(key, row.body_encrypted)
        : yield* webhookPayload(sql, ownerId, {
            id,
            event: row.event,
            timestamp: row.timestamp,
            threadId: row.thread_id,
            turnId: row.turn_id,
            interactionId: row.interaction_id,
            archiveSeq: row.archive_seq,
          });

    if (!body) {
      yield* sql`DELETE FROM external_mcp_deliveries WHERE id=${id}`;

      return;
    }

    if (!row.body_encrypted)
      yield* sql`UPDATE external_mcp_deliveries SET body_encrypted=${encryptSecret(key, body)} WHERE id=${id}`;

    return { row, body };
  });
}

function receipt(sql: Database, id: string, result: Attempt, next: number | null) {
  return sql`UPDATE external_mcp_deliveries SET attempt_count=attempt_count+1,latency_ms=${result.latencyMs},
    status_code=${result.statusCode},error=${result.error},next_attempt_ms=${next},
    body_encrypted=CASE WHEN ${next} IS NULL THEN NULL ELSE body_encrypted END
    WHERE id=${id} AND next_attempt_ms IS NOT NULL RETURNING id`;
}

export function finish(sql: Database, ownerId: string, row: Delivery, result: Attempt, now: number, retryMs: number) {
  return Effect.gen(function* () {
    const retry = (result.statusCode === null || result.statusCode >= 500) && row.attempt_count < 2;
    const [saved] = yield* receipt(sql, row.delivery_id, result, retry ? now + retryMs * 2 ** row.attempt_count : null);

    if (!saved || result.error || row.event === "interaction.created") return;

    const [disabled] = yield* sql`UPDATE external_mcp_webhooks SET enabled=0,updated_at=${new Date(now)}
      WHERE owner_user_id=${ownerId} AND id=${row.id} AND one_shot=1 RETURNING id`;

    if (disabled) yield* discardPending(sql, row.id);
  });
}

export function recordTest(sql: Database, ownerId: string, webhookId: string, id: string, result: Attempt) {
  return Effect.gen(function* () {
    yield* sql`INSERT INTO external_mcp_deliveries(id,webhook_id,event)
      SELECT ${id},id,'webhook.test' FROM external_mcp_webhooks WHERE id=${webhookId} AND owner_user_id=${ownerId}`;
    yield* receipt(sql, id, result, null);
  });
}
