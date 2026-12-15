import { databaseNow, rowLock, secondsFromNow } from "./storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { type JsonValue } from "@bufbuild/protobuf";
import { IMAGE_REPLY_LIMITS } from "@canopy/domain/image-replies";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { CallSource } from "./agent-bus-types.ts";
import { Invalid } from "./store.ts";
import type { ImageMessageSource } from "./image-message.ts";
import type { PreparedAttachment } from "./prepared-attachment.ts";

/** The destination binds the files and commits their reservation in its message transaction. */
export interface ThreadFileTransfer {
  input: ImagePublication;
  lease: ImageLease;
  files: readonly PreparedAttachment[];
  chargedBytes: number;
}

/** Message batches are staged sequentially, then bound together in the send transaction. */
export interface MessageFileTransfer {
  input: ImagePublication;
  lease: ImageLease;
  files: readonly (() => PreparedAttachment)[];
}

export interface ImagePublication {
  /** Reserve peak capacity for one file, independent of the media publication quota. */
  message?: true;
  source: CallSource;
  ownerId: string;
  workerId: string;
  requestHash: string;
  count: number;
  maxBytes: number;
  markdown?: ImageMessageSource;
}

export function transferTimeoutMs(input: ImagePublication) {
  return input.message ? 300_000 : IMAGE_REPLY_LIMITS.transferMs;
}

export interface ImageLease {
  token: string;
  budget: number;
  expiresAt: Date;
}

/** Always acquire the execution row before attachments/timeline replication locks. */
export function lockImageSource(sql: SqlClient.SqlClient, input: ImagePublication) {
  return Effect.gen(function* () {
    const thread = yield* sql`SELECT id FROM threads WHERE id=${input.source.threadId}
      AND owner_user_id=${input.ownerId} AND worker_id=${input.workerId}
      AND deleted_at IS NULL AND archived_at IS NULL ${rowLock(sql)}`;

    const turn = yield* sql`SELECT id FROM turns WHERE id=${input.source.turnId}
      AND thread_id=${input.source.threadId} AND status='running' ${rowLock(sql)}`;

    if (!thread.length || !turn.length) return yield* Effect.fail(new Invalid("This turn is no longer running."));
  });
}

/** Idempotency and concurrency are shared by every gateway process, including after a restart. */
export function reserveImages(sql: SqlClient.SqlClient, input: ImagePublication) {
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* lockImageSource(sql, input);
      yield* sql`SELECT id FROM workers WHERE id=${input.workerId} ${rowLock(sql)}`;

      const completed = yield* sql<{ source_thread_id: string; result: JsonValue | null; status: string }>`
        SELECT source_thread_id,result,status FROM agent_bus_calls WHERE id=${input.source.callId}`.pipe(
        Effect.map(jsonRows(sql, "result")),
      );

      if (completed[0]) {
        if (completed[0].source_thread_id !== input.source.threadId || completed[0].status !== "completed")
          return yield* Effect.fail(new Invalid("This publication is unavailable. Use a new call."));

        return { result: completed[0].result ?? {} };
      }

      const previous = yield* sql<{ thread_id: string; request_hash: string; active: boolean }>`
        SELECT thread_id,request_hash,expires_at > ${databaseNow(sql)} AS active FROM thread_image_publications
        WHERE call_id=${input.source.callId}`;

      if (previous[0]) {
        if (previous[0].thread_id !== input.source.threadId || previous[0].request_hash !== input.requestHash)
          return yield* Effect.fail(new Invalid("This call already identifies another publication."));

        if (previous[0].active) return { wait: true } as const;
      }

      yield* sql`DELETE FROM thread_image_publications WHERE state='reserved' AND expires_at<=${databaseNow(sql)}
        AND worker_id=${input.workerId}`;

      const active = yield* sql<{ thread_id: string }>`SELECT thread_id FROM thread_image_publications
        WHERE worker_id=${input.workerId} AND state='reserved' AND expires_at>${databaseNow(sql)}`;

      if (active.length >= 2 || active.some((row) => row.thread_id === input.source.threadId))
        return yield* Effect.fail(new Invalid("Attachments are already being prepared. Try again when they finish."));

      const budget = input.message ? input.maxBytes : yield* publicationBudget(sql, input);
      const seconds = transferTimeoutMs(input) / 1000;
      const token = Bun.randomUUIDv7();

      const rows = yield* sql<{ expires_at: Date | string }>`INSERT INTO thread_image_publications
        (call_id,thread_id,turn_id,worker_id,request_hash,lease_token,expires_at,state,image_count,size_bytes)
        VALUES (${input.source.callId},${input.source.threadId},${input.source.turnId},
          ${input.workerId},${input.requestHash},${token},${secondsFromNow(sql, seconds)},'reserved',
          ${input.count},${budget}) RETURNING expires_at`;

      return { lease: { token, budget, expiresAt: new Date(rows[0]!.expires_at) } };
    }),
  );
}

export function commitThreadFileTransfer(sql: SqlClient.SqlClient, callId: string, lease: ImageLease, bytes: number) {
  return Effect.gen(function* () {
    if (bytes <= 0 || bytes > lease.budget)
      return yield* Effect.fail(new Invalid("The attachment transfer exceeded its limit. Send smaller files."));

    const committed = yield* sql`UPDATE thread_image_publications SET state='committed',size_bytes=${bytes}
      WHERE call_id=${callId} AND lease_token=${lease.token} AND state='reserved' AND expires_at>${databaseNow(sql)}
      RETURNING call_id`;

    if (!committed.length) return yield* Effect.fail(new Invalid("The attachment transfer expired. Try again."));
  });
}

export function releaseImages(sql: SqlClient.SqlClient, callId: string, token: string) {
  return sql`DELETE FROM thread_image_publications WHERE call_id=${callId}
    AND lease_token=${token} AND state='reserved'`.pipe(Effect.asVoid);
}

function publicationBudget(sql: SqlClient.SqlClient, input: ImagePublication) {
  return Effect.gen(function* () {
    const totals = yield* sql<{ count: string; bytes: string }>`
        SELECT CAST(coalesce(sum(image_count),0) AS TEXT) AS count,CAST(coalesce(sum(size_bytes),0) AS TEXT) AS bytes
        FROM thread_image_publications WHERE turn_id=${input.source.turnId}
          AND (state='committed' OR expires_at>${databaseNow(sql)})`;

    const budget = Math.min(input.maxBytes, IMAGE_REPLY_LIMITS.turnBytes - Number(totals[0]!.bytes));

    if (Number(totals[0]!.count) + input.count > IMAGE_REPLY_LIMITS.turnCount || budget <= 0)
      return yield* Effect.fail(
        new Invalid("This turn reached its attachment limit. Publish fewer files in a new turn."),
      );

    return budget;
  });
}

/** The durable send receipt replaces the in-flight reservation. A stale sender cannot claim it. */
export function claimMessageTransfer(sql: SqlClient.SqlClient, callId: string, lease: ImageLease) {
  return Effect.gen(function* () {
    const claimed = yield* sql`DELETE FROM thread_image_publications
      WHERE call_id=${callId} AND lease_token=${lease.token} AND state='reserved' AND expires_at>${databaseNow(sql)}
      RETURNING call_id`;

    if (!claimed.length) return yield* Effect.fail(new Invalid("The attachment transfer expired. Try again."));
  });
}
