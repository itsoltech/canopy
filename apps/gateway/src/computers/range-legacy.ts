import { create, toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { createHash } from "node:crypto";
import { isSqlite } from "../store/storage-sql.ts";
import { enqueueLegacy } from "../store/range-seed.ts";
import { StoredThreadFields } from "../store/stored-thread-fields.ts";
import { saveSqliteContent } from "./range-content-write.ts";
import { contentHash } from "./range-leases.ts";

/** Called under the source barrier when legacy_ready is false. Converts moved history entity by entity. */
export function prepareRangeLegacy(sql: SqlClient.SqlClient, thread: string) {
  return Effect.gen(function* () {
    yield* sql`DELETE FROM thread_replication_seed_entities WHERE thread_id=${thread}`;

    const saved = (yield* sql<{
      size: number;
    }>`SELECT octet_length(history) AS size FROM computer_moved_threads WHERE thread_id=${thread}`)[0];

    if (saved) {
      const run = Effect.runPromiseWith(yield* Effect.context<never>());

      const iterator = new StoredThreadFields(
        { query: <A extends object>(text: string, params: unknown[]) => run(sql.unsafe<A>(text, params)) },
        thread,
        saved.size,
      ).entities();

      while (true) {
        const next = yield* Effect.promise(() => iterator.next());

        if (next.done) break;
        const entity = next.value;
        const kind = `legacy_${entity.value.case}`;

        const record = create(ui.ThreadSyncRecordSchema, {
          key: `${kind}:${entity.id}`,
          value: entity.value,
          position: entity.position,
        });

        if (entity.length > 24 * 1024) {
          const content = yield* Effect.gen(function* () {
            if (isSqlite(sql)) {
              // Hash in bounded chunks; the final INSERT copies the slice inside SQLite.
              const digest = createHash("sha256");

              for (let at = 0; at < entity.length; at += 256 * 1024) {
                const [chunk] = yield* sql<{
                  bytes: Uint8Array;
                }>`SELECT substr(history,${entity.start + at + 1},${Math.min(256 * 1024, entity.length - at)}) AS bytes
                  FROM computer_moved_threads WHERE thread_id=${thread}`;

                digest.update(chunk!.bytes);
              }

              const sha = digest.digest("hex");
              yield* saveSqliteContent(
                sql,
                thread,
                sha,
                sql`SELECT substr(history,${entity.start + 1},${entity.length}) AS data FROM computer_moved_threads
                  WHERE thread_id=${thread}`,
              );

              return { sha };
            }

            return (yield* sql<{
              sha: string;
            }>`WITH bytes AS (SELECT substring(history FROM ${entity.start + 1}::integer FOR ${entity.length}::integer) AS data
            FROM computer_moved_threads WHERE thread_id=${thread}), saved AS (
            INSERT INTO thread_replication_content(thread_id,sha256,data) SELECT ${thread},encode(sha256(data),'hex'),data FROM bytes
              ON CONFLICT DO NOTHING RETURNING sha256)
            SELECT encode(sha256(data),'hex') AS sha FROM bytes`)[0]!;
          });

          record.content = create(ui.ThreadSyncContentSchema, {
            sha256: content.sha,
            sizeBytes: BigInt(entity.length),
            typeName: entity.typeName,
          });

          if (record.value.case === "item") record.value.value.contentRef = record.content;
        }

        let turnId = "";

        if (entity.value.case === "item") turnId = entity.value.value.turnId;

        if (entity.value.case === "turn") turnId = entity.value.value.id;

        yield* sql`INSERT INTO thread_replication_seed_entities(thread_id,kind,entity_id,payload,turn_id,position,content_sha256,content_indexed)
          VALUES(${thread},${kind},${entity.id},${toBinary(ui.ThreadSyncRecordSchema, record)},${turnId},${entity.position},${contentHash(record) ?? null},true)
          ON CONFLICT(thread_id,kind,entity_id) DO UPDATE SET payload=excluded.payload,turn_id=excluded.turn_id,
            position=excluded.position,content_sha256=excluded.content_sha256,content_indexed=true`;
        yield* enqueueLegacy(sql, thread, kind, entity.id);
      }
    }

    yield* sql`UPDATE thread_replication_clock SET legacy_ready=true WHERE thread_id=${thread}`;
  });
}
