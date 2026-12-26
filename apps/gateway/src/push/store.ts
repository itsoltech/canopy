import { databaseNow, isSqlite, secondsFromNow, rowLock } from "../store/storage-sql.ts";
import { daysFromNow, eligiblePushEvent, mutedThread, pushWallTime } from "./sql.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { ownerModule } from "../store/module-access.ts";

import type { PushPlatform } from "./subscriptions.ts";

export type PushEvent = "turn" | "interaction" | "message" | "approval" | "autoresearch";

export type PushJob = {
  id: string;
  destination_id: string;
  registration_id: string;
  device_id: string;
  event_kind: PushEvent;
  event_id: string;
  attempts: number;
  ticket_id: string | null;
  platform: PushPlatform;
  encrypted_token: Uint8Array;
  encrypted_preview_key: Uint8Array;
};

export const registered = (sql: SqlClient.SqlClient) => sql`
  JOIN mobile_devices d ON d.id = o.device_id AND d.owner_user_id = o.owner_user_id
    AND d.revoked_at IS NULL AND d.client_kind = 'mobile' AND d.platform IN ('ios', 'android')
  JOIN mobile_push_subscriptions s ON s.device_id = d.id AND s.registration_id = o.registration_id AND s.expires_at > ${databaseNow(sql)}`;

const finishedRun = (sql: SqlClient.SqlClient) =>
  isSqlite(sql)
    ? sql`EXISTS (SELECT 1 FROM autoresearch_runs r WHERE r.owner_user_id = o.owner_user_id AND r.id = o.destination_id
      AND r.status IN ('completed','stopped','failed'))`
    : sql`false`;

const reachable = (sql: SqlClient.SqlClient) => sql`(
  (o.event_kind = 'autoresearch' AND ${ownerModule(sql, sql`o.owner_user_id`, "threads")} AND ${finishedRun(sql)})
  OR
  (o.event_kind IN ('turn', 'interaction') AND ${ownerModule(sql, sql`o.owner_user_id`, "threads")}
    AND EXISTS (SELECT 1 FROM threads t WHERE t.id = o.destination_id AND t.owner_user_id = o.owner_user_id
      AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL AND t.origin <> 'agent'))
  OR
  (o.event_kind IN ('message', 'approval') AND ${ownerModule(sql, sql`o.owner_user_id`, "bots")}
    AND EXISTS (SELECT 1 FROM bots b WHERE b.id = o.destination_id AND b.owner_user_id = o.owner_user_id
      AND b.archived_at IS NULL AND b.deleted_at IS NULL AND b.moved_to IS NULL))
)`;

const deliverable = (sql: SqlClient.SqlClient) => sql`${reachable(sql)} AND ${eligiblePushEvent(sql)}
  AND (o.event_kind NOT IN ('turn', 'interaction') OR NOT ${mutedThread(sql, sql`o.destination_id`, sql`o.owner_user_id`)})`;

export const resolveMobilePush = (owner: string, device: string, id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<Pick<PushJob, "destination_id" | "event_kind">>`
      SELECT o.destination_id, o.event_kind FROM mobile_push_outbox o ${registered(sql)}
      WHERE o.id = ${id} AND o.owner_user_id = ${owner} AND o.device_id = ${device}
        AND o.attempts > 0 AND o.created_at > ${daysFromNow(sql, -1)} AND ${reachable(sql)}`;

    return rows[0];
  });

/** The read, answer or expiry that makes a delivered push of row `o` stale. */
export const dismissibleEvent = (sql: SqlClient.SqlClient) => sql`(
  (o.event_kind = 'autoresearch' AND NOT ${finishedRun(sql)})
  OR
  (o.event_kind = 'turn' AND EXISTS (
    SELECT 1 FROM turns u JOIN thread_reads r ON r.thread_id = u.thread_id AND r.user_id = o.owner_user_id
    WHERE u.id = o.event_id AND u.thread_id = o.destination_id AND NOT r.marked_unread
      AND (u.last_seq <= r.seen_seq OR (u.last_seq IS NULL AND u.completed_at <= r.seen_at))
  ))
  OR (o.event_kind = 'interaction' AND EXISTS (
    SELECT 1 FROM interaction_requests i WHERE i.id = o.event_id AND i.thread_id = o.destination_id
      AND (i.status <> 'pending' OR i.expires_at <= ${databaseNow(sql)})
  ))
  OR (o.event_kind = 'message' AND EXISTS (
    SELECT 1 FROM bot_messages m JOIN bots b ON b.id = m.bot_id AND b.owner_user_id = o.owner_user_id
    WHERE m.id = o.event_id AND m.bot_id = o.destination_id AND m.seq <= b.last_read_seq
  ))
  OR (o.event_kind = 'approval' AND EXISTS (
    SELECT 1 FROM bot_approvals a JOIN bots b ON b.id = a.bot_id AND b.owner_user_id = o.owner_user_id
    WHERE a.id = o.event_id AND a.bot_id = o.destination_id AND (a.status <> 'pending' OR
      (NOT (a.parked AND a.kind='question') AND a.expires_at <= ${databaseNow(sql)}))
  ))
)`;

export const dismissibleMobilePush = (owner: string, device: string, ids: string[]) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql<{ id: string }>`
      SELECT o.id FROM mobile_push_outbox o ${registered(sql)}
      WHERE o.id IN ${sql.in(ids)} AND o.owner_user_id = ${owner} AND o.device_id = ${device}
        AND o.attempts > 0 AND o.created_at > ${daysFromNow(sql, -1)} AND ${dismissibleEvent(sql)}`;
  });

export const livePushJob = (sql: SqlClient.SqlClient, owner: string, job: PushJob) => sql`
  (SELECT o.destination_id, o.event_id, o.owner_user_id FROM mobile_push_outbox o ${registered(sql)}
    WHERE o.id = ${job.id} AND o.owner_user_id = ${owner} AND o.attempts = ${job.attempts}
      AND o.created_at > ${secondsFromNow(sql, -300)} AND ${deliverable(sql)}) o`;

export const managedGrant = (sql: SqlClient.SqlClient, origin: string) => sql`
  JOIN mobile_push_grants g ON g.device_id = d.id AND g.id = s.managed_grant_id AND g.platform = d.platform
    AND g.origin = ${origin} AND g.expires_at > ${pushWallTime(sql)}`;

export const claimPushJobs = (owner: string, managedOrigin: string | undefined) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    // Materialize the registration with the candidate before advancing its lease. The
    // UPDATE claims the batch atomically. PostgreSQL also skips rows held by another sender.
    return yield* sql<PushJob>`WITH due AS MATERIALIZED (
      SELECT o.id, d.platform, s.encrypted_token, s.encrypted_preview_key
      FROM mobile_push_outbox o ${registered(sql)}
        ${managedOrigin ? managedGrant(sql, managedOrigin) : sql``}
      WHERE o.owner_user_id = ${owner} AND o.next_attempt_at <= ${databaseNow(sql)}
        ${managedOrigin ? sql`` : sql`AND s.managed_grant_id IS NULL`}
        AND ((o.ticket_id IS NOT NULL AND o.created_at > ${daysFromNow(sql, -1)})
          OR (o.ticket_id IS NULL AND o.attempts < 5 AND o.created_at > ${secondsFromNow(sql, -300)} AND ${deliverable(sql)}))
      ORDER BY o.next_attempt_at, o.id LIMIT 4 ${rowLock(sql, sql`FOR UPDATE OF o SKIP LOCKED`)}
    )
    UPDATE mobile_push_outbox SET attempts = attempts + 1, next_attempt_at = ${secondsFromNow(sql, 60)}
    WHERE id IN (SELECT id FROM due)
    RETURNING id, destination_id, registration_id, device_id, event_kind, event_id, attempts, ticket_id,
      (SELECT platform FROM due WHERE due.id = mobile_push_outbox.id) AS platform,
      (SELECT encrypted_token FROM due WHERE due.id = mobile_push_outbox.id) AS encrypted_token,
      (SELECT encrypted_preview_key FROM due WHERE due.id = mobile_push_outbox.id) AS encrypted_preview_key`;
  });

type DeliveryGrant = {
  grant_id: string;
  grant_expires_at: string;
  encrypted_bearer: Uint8Array;
  expo_token_hash: Uint8Array;
};

export const livePushDelivery = (owner: string, job: PushJob, managedOrigin: string | undefined) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const [live] = yield* sql<{ id: string } & Partial<DeliveryGrant>>`
      SELECT o.id ${
        managedOrigin
          ? sql`, g.id AS grant_id, CAST(g.expires_at AS TEXT) AS grant_expires_at,
        g.encrypted_bearer, g.expo_token_hash`
          : sql``
      }
      FROM mobile_push_outbox o ${registered(sql)}
        ${managedOrigin ? managedGrant(sql, managedOrigin) : sql``}
      WHERE o.id = ${job.id} AND o.owner_user_id = ${owner} AND o.attempts = ${job.attempts}
        AND o.next_attempt_at IS NOT NULL ${managedOrigin ? sql`` : sql`AND s.managed_grant_id IS NULL`}
        AND ((o.ticket_id IS NOT NULL AND o.created_at > ${daysFromNow(sql, -1)})
          OR (o.ticket_id IS NULL AND o.created_at > ${secondsFromNow(sql, -300)} AND ${deliverable(sql)}))`;

    return live;
  });

export const settlePushJob = (
  owner: string,
  job: PushJob,
  result: { outcome: "accepted"; ticketId: string } | { outcome: "done" | "retry" | "unregistered" },
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const retryDelay = { accepted: 900, retry: job.ticket_id ? 300 : 30, done: null, unregistered: null };
    const wait = retryDelay[result.outcome];
    const ticket = result.outcome === "accepted" ? result.ticketId : job.ticket_id;

    yield* sql.withTransaction(
      Effect.gen(function* () {
        const settled = yield* sql`UPDATE mobile_push_outbox AS o
          SET next_attempt_at = ${wait === null ? sql`NULL` : secondsFromNow(sql, wait)}, ticket_id = ${ticket}
          WHERE o.id = ${job.id} AND o.owner_user_id = ${owner} AND o.attempts = ${job.attempts}
            AND o.next_attempt_at IS NOT NULL AND EXISTS (SELECT 1 FROM mobile_push_subscriptions s
              WHERE s.device_id = o.device_id AND s.registration_id = o.registration_id)
          RETURNING id`;

        // A stale provider receipt cannot disable a replacement token/key.
        if (settled.length && result.outcome === "unregistered")
          yield* sql`DELETE FROM mobile_push_subscriptions
            WHERE registration_id = ${job.registration_id} AND device_id IN (
              SELECT id FROM mobile_devices WHERE id = ${job.device_id} AND owner_user_id = ${owner})`;
      }),
    );
  });

export const prunePush = (sql: SqlClient.SqlClient, owner: string, batch: number) =>
  Effect.gen(function* () {
    const outbox = yield* sql`DELETE FROM mobile_push_outbox WHERE id IN (
      SELECT id FROM mobile_push_outbox WHERE owner_user_id = ${owner} AND created_at <= ${daysFromNow(sql, -1)}
      ORDER BY created_at LIMIT ${batch} ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}) RETURNING id`;

    const enrollments = yield* sql`DELETE FROM mobile_push_enrollments WHERE device_id IN (
      SELECT e.device_id FROM mobile_push_enrollments e JOIN mobile_devices d ON d.id = e.device_id
      WHERE d.owner_user_id = ${owner} AND e.expires_at <= ${databaseNow(sql)}
      LIMIT ${batch} ${rowLock(sql, sql`FOR UPDATE OF e SKIP LOCKED`)}) RETURNING device_id`;

    const grants = yield* sql`DELETE FROM mobile_push_grants WHERE device_id IN (
      SELECT g.device_id FROM mobile_push_grants g JOIN mobile_devices d ON d.id = g.device_id
      WHERE d.owner_user_id = ${owner} AND g.expires_at <= ${daysFromNow(sql, -90)}
      LIMIT ${batch} ${rowLock(sql, sql`FOR UPDATE OF g SKIP LOCKED`)}) RETURNING device_id`;

    const subscriptions = yield* sql`DELETE FROM mobile_push_subscriptions WHERE device_id IN (
      SELECT s.device_id FROM mobile_push_subscriptions s JOIN mobile_devices d ON d.id = s.device_id
      WHERE d.owner_user_id = ${owner} AND (s.expires_at <= ${databaseNow(sql)} OR d.revoked_at IS NOT NULL)
      LIMIT ${batch} ${rowLock(sql, sql`FOR UPDATE OF s SKIP LOCKED`)}) RETURNING device_id`;

    const revocations = yield* sql`DELETE FROM mobile_push_revocations WHERE id IN (
      SELECT id FROM mobile_push_revocations WHERE owner_user_id = ${owner} AND expires_at <= ${databaseNow(sql)}
      ORDER BY expires_at LIMIT ${batch} ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}) RETURNING id`;

    return outbox.length + subscriptions.length + enrollments.length + grants.length + revocations.length;
  });
