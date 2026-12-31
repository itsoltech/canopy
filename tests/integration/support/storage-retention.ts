import { createHash } from "node:crypto";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { TestGateway } from "./gateway.ts";

export const storageQuery = <T extends object>(gateway: TestGateway, sql: string, args: readonly unknown[] = []) =>
  gateway.core.linkedAgents.query<T>(sql, [...args]);

/** The normal update trigger refreshes this timestamp; bypass only inside this isolated fixture transaction. */
export const ageSettledThread = (gateway: TestGateway, threadId: string) =>
  gateway.runtime.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO canopy_replication_adjustments VALUES('threads',${threadId},'threads_initial_order')`;
          yield* sql`UPDATE threads SET updated_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now','-2 hours') WHERE id=${threadId}`;
          yield* sql`DELETE FROM canopy_replication_adjustments WHERE table_name='threads' AND entity_id=${threadId} AND reason='threads_initial_order'`;
        }),
      );
    }),
  );

/** Row counts and stored byte measurements for this thread. */
export async function storageSizes(gateway: TestGateway, threadId: string) {
  const tables = [
    "thread_events",
    "thread_items",
    "thread_replication_journal",
    "thread_replication_content",
    "worker_commands",
  ];

  type SizeRow =
    | { table: string; rows?: number }
    | { table: string; rows?: number; logical_data_bytes?: number }
    | {
        table: string;
        raw_stored_bytes?: number;
        raw_json_bytes?: number;
        raw_refs_json_bytes?: number;
        payload_json_bytes?: number;
      };

  const sizes: SizeRow[] = [];

  for (const table of tables) {
    const [row] = await storageQuery<{ rows: number }>(
      gateway,
      `SELECT count(*) AS rows FROM ${table} WHERE thread_id=$1`,
      [threadId],
    );

    sizes.push({ table, ...row });
  }

  const [blobs] = await storageQuery<{ rows: number; logical_data_bytes: number }>(
    gateway,
    `SELECT count(*) AS rows, coalesce(sum(octet_length(data)),0) AS logical_data_bytes FROM blobs WHERE sha256 IN (
      SELECT sha256 FROM thread_blobs WHERE thread_id=$1
      UNION SELECT sha256 FROM attachments WHERE thread_id=$1
      UNION SELECT thumb_sha256 FROM attachments WHERE thread_id=$1)`,
    [threadId],
  );

  sizes.push({ table: "blobs", ...blobs });

  const [eventColumns] = await storageQuery<{
    raw_stored_bytes: number;
    raw_json_bytes: number;
    raw_refs_json_bytes: number;
    payload_json_bytes: number;
  }>(
    gateway,
    `SELECT coalesce(sum(coalesce(octet_length(raw_storage), octet_length(raw), 0)),0) AS raw_stored_bytes,
    coalesce(sum(coalesce(octet_length(raw), 0)),0) AS raw_json_bytes,
    coalesce(sum(coalesce(octet_length(raw_payload_refs), 0)),0) AS raw_refs_json_bytes,
    coalesce(sum(coalesce(octet_length(payload), 0)),0) AS payload_json_bytes
    FROM thread_events WHERE thread_id=$1`,
    [threadId],
  );

  sizes.push({ table: "thread_events_columns", ...eventColumns });

  return sizes;
}

export async function projectedDigest(gateway: TestGateway, threadId: string) {
  const rows = await storageQuery<{ item_id: string; type: string; status: string; content: string }>(
    gateway,
    "SELECT item_id,type,status,content FROM thread_items WHERE thread_id=$1 ORDER BY first_seq,item_id",
    [threadId],
  );

  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

/** Hash reconstructed raw events so provider envelopes never appear in test output. */
export async function rawContents(gateway: TestGateway, threadId: string, throughSeq: string | null = null) {
  const rows = await storageQuery<{ seq: number | bigint; raw: string | null }>(
    gateway,
    `SELECT seq, raw FROM thread_event_sources
      WHERE thread_id=$1 AND ($2 IS NULL OR seq<=$2)
      ORDER BY seq`,
    [threadId, throughSeq === null ? null : BigInt(throughSeq)],
  );

  const hash = createHash("sha256");
  let reconstructedJsonBytes = 0;

  for (const row of rows) {
    const raw = row.raw ?? "";
    reconstructedJsonBytes += Buffer.byteLength(raw);
    hash.update(`${row.seq}:${raw}\n`);
  }

  return {
    digest: hash.digest("hex"),
    through_seq: String(rows.at(-1)?.seq ?? 0),
    reconstructed_json_bytes: reconstructedJsonBytes,
  };
}
