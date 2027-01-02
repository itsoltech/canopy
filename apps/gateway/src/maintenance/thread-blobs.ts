import { rowLock, isSqlite, uuidSet, textSet } from "../store/storage-sql.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";

const BATCH = 64;

/** Called under the purged thread's lifecycle lock, inside the maintenance transaction. */
export const pruneThreadBlobs = (sql: SqlClient.SqlClient, threadId: string, budget: number) =>
  Effect.gen(function* () {
    const key = isSqlite(sql) ? sql`rowid` : sql`ctid`;

    const staged = yield* sql`DELETE FROM worker_preview_uploads WHERE ${key} IN (
      SELECT ${key} FROM worker_preview_uploads WHERE thread_scope=${threadId}
      ORDER BY sha256 LIMIT ${Math.min(BATCH, budget)} ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}) RETURNING 1`;

    // Reserve the reference plus at most two blobs per attachment and one per preview.
    const remaining = budget - staged.length;
    const attachmentLimit = Math.min(BATCH, Math.floor(remaining / 3));

    const attachments = yield* sql<{ id: string; sha256: string; thumb_sha256: string | null }>`
      SELECT id,sha256,thumb_sha256 FROM attachments WHERE thread_id=${threadId}
      ORDER BY id LIMIT ${attachmentLimit} ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}`;

    const previewLimit = Math.min(BATCH, Math.floor((remaining - 3 * attachments.length) / 2));

    const previews = yield* sql<{
      sha256: string;
      retained: boolean;
    }>`SELECT sha256,verified OR retained_history AS retained FROM thread_blobs
      WHERE thread_id=${threadId} ORDER BY sha256 LIMIT ${previewLimit} ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}`;

    const hashes = [
      ...new Set([
        ...attachments.flatMap((row) => (row.thumb_sha256 ? [row.sha256, row.thumb_sha256] : [row.sha256])),
        ...previews.filter((row) => row.retained).map((row) => row.sha256),
      ]),
    ].sort();

    // Every blob/reference INSERT takes this same lock. The following statements then see
    // references committed while we waited; an upload inserts bytes and ownership atomically.
    if (hashes.length && !isSqlite(sql))
      yield* sql`SELECT pg_advisory_xact_lock(hashtextextended('canopy.blob.'||hash,0))
        FROM (SELECT unnest(${hashes}::text[]) AS hash ORDER BY 1) ordered`;

    if (attachments.length) {
      // An attachment can still belong to an unsent draft on another device/target.
      // Preserve its bytes and make that draft's copy independent of the removed turn.
      yield* sql`UPDATE attachments AS a SET thread_id=NULL,turn_id=NULL WHERE thread_id=${threadId}
        AND id IN (${uuidSet(
          sql,
          attachments.map((row) => row.id),
        )})
        AND (EXISTS(SELECT 1 FROM composer_draft_attachments d WHERE d.attachment_id=a.id)
          OR EXISTS(SELECT 1 FROM bot_composer_drafts d WHERE d.owner_user_id=a.owner_user_id
            AND (d.attachment_ids IS NULL OR ${isSqlite(sql) ? sql`a.id IN (SELECT value FROM json_each(d.attachment_ids))` : sql`a.id=ANY(d.attachment_ids)`})))`;
      yield* sql`DELETE FROM attachments WHERE thread_id=${threadId} AND id IN (${uuidSet(
        sql,
        attachments.map((row) => row.id),
      )})`;
    }

    if (previews.length)
      yield* sql`DELETE FROM thread_blobs WHERE thread_id=${threadId} AND sha256 IN (${textSet(
        sql,
        previews.map((row) => row.sha256),
      )})`;

    const removed = hashes.length
      ? yield* sql`DELETE FROM blobs AS b WHERE sha256 IN (${textSet(sql, hashes)})
        AND NOT EXISTS(SELECT 1 FROM attachments a WHERE a.sha256=b.sha256 OR a.thumb_sha256=b.sha256)
        AND NOT EXISTS(SELECT 1 FROM thread_blobs t WHERE t.sha256=b.sha256 AND (t.verified OR t.retained_history))
        RETURNING 1`
      : [];

    return staged.length + attachments.length + previews.length + removed.length;
  });
