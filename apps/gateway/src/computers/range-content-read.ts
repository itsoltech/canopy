import { runDatabase } from "../database-runner.ts";
import { databaseNow, isSqlite } from "../store/storage-sql.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { ComputerDatabaseRuntime } from "./ports.ts";
import { rangeResult } from "./range-effects.ts";

/** The full record stays in SQL; neither the DB driver nor HTTP/2 sees an unbounded row. */
export function readRangeContent(
  runtime: ComputerDatabaseRuntime,
  owner: string,
  request: ui.ThreadSyncContentRequest,
) {
  if (!/^[a-f0-9]{64}$/.test(request.sha256) || request.offset > 2_147_483_646n)
    throw new ConnectError("Invalid thread content range", Code.InvalidArgument);
  const length = Math.min(request.length || 32 * 1024, 48 * 1024);

  return runDatabase(
    runtime,
    Effect.exit(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const offset = Number(request.offset);
        const slice = sql`substr(data,${offset + 1},${length})`;

        const chunk = isSqlite(sql)
          ? sql`CASE WHEN original_bytes IS NULL THEN ${slice}
              WHEN original_bytes<=${offset} THEN x''
              ELSE canopy_unpack_range(data,original_bytes,${offset},${length}) END AS data,
              CAST(coalesce(original_bytes,length(data)) AS TEXT) AS size`
          : sql`${slice} AS data,CAST(octet_length(data) AS TEXT) AS size`;

        const row = (yield* sql<{
          data: Uint8Array;
          size: string;
        }>`UPDATE thread_replication_content AS c SET last_referenced_at=${databaseNow(sql)}
            WHERE c.thread_id=${request.threadId} AND c.sha256=${request.sha256}
              AND EXISTS(SELECT 1 FROM threads t WHERE t.id=c.thread_id AND t.owner_user_id=${owner} AND t.deleted_at IS NULL)
            RETURNING ${chunk}`)[0];

        if (!row) return yield* Effect.fail(new ConnectError("Thread content not found", Code.NotFound));

        if (request.offset > BigInt(row.size))
          return yield* Effect.fail(new ConnectError("Thread content offset is out of range", Code.OutOfRange));

        return create(ui.ThreadSyncContentChunkSchema, {
          data: row.data,
          offset: request.offset,
          sizeBytes: BigInt(row.size),
        });
      }),
    ),
  ).then(rangeResult);
}
