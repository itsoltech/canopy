import { daysFromNow, secondsFromNow, rowLock, isSqlite } from "../store/storage-sql.ts";
import { create, toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { compactRollups, decodeRollup, encodeRollup } from "../diagnostics/rollup.ts";

/** Shares the durable maintenance lease. A late minute invalidates its hour via compacted=false. */
export const pruneDiagnostics = (sql: SqlClient.SqlClient, owner: string) =>
  Effect.gen(function* () {
    const currentHour = isSqlite(sql)
      ? sql`strftime('%Y-%m-%dT%H:00:00.000000Z','now')`
      : sql`date_trunc('hour',now())`;

    let touched =
      (yield* sql`DELETE FROM diagnostics_rollups WHERE (owner_user_id,computer_id,resolution,bucket_start) IN (
    SELECT owner_user_id,computer_id,resolution,bucket_start FROM diagnostics_rollups
    WHERE owner_user_id=${owner} AND resolution=3600 AND bucket_start<${daysFromNow(sql, -30)}
    ORDER BY bucket_start LIMIT 64 ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}) RETURNING bucket_start`).length;

    const homes = yield* sql<{ computer_id: string }>`SELECT s.computer_id FROM diagnostics_state s
    WHERE s.owner_user_id=${owner} AND EXISTS (
      SELECT 1 FROM diagnostics_rollups r WHERE r.owner_user_id=s.owner_user_id AND r.computer_id=s.computer_id
      AND r.resolution=60 AND NOT r.compacted AND r.bucket_start<${currentHour})
    ORDER BY s.computer_id LIMIT 1 ${rowLock(sql, sql`FOR UPDATE OF s SKIP LOCKED`)}`;

    const computer = homes[0]?.computer_id;

    if (computer) {
      const hours = yield* sql<{
        hour: Date | string;
      }>`SELECT ${isSqlite(sql) ? sql`CASE WHEN bucket_start='-infinity' THEN bucket_start ELSE substr(bucket_start,1,13)||':00:00.000000Z' END` : sql`date_trunc('hour',bucket_start)`} AS hour FROM diagnostics_rollups
      WHERE owner_user_id=${owner} AND computer_id=${computer} AND resolution=60 AND NOT compacted
      AND bucket_start<${currentHour} ORDER BY bucket_start LIMIT 1`;

      const hour = hours[0]?.hour;

      if (hour) {
        const until = isSqlite(sql)
          ? sql`canopy_timestamp_add(${hour},3600000)`
          : sql`${hour}::timestamptz+interval '1 hour'`;

        const rows = yield* sql<{ payload: Uint8Array }>`SELECT payload FROM diagnostics_rollups
        WHERE owner_user_id=${owner} AND computer_id=${computer} AND resolution=60
        AND bucket_start>=${hour} AND bucket_start<${until} ORDER BY bucket_start LIMIT 60`;

        let bytes: Uint8Array;

        try {
          bytes = encodeRollup(compactRollups(rows.map((row) => decodeRollup(row.payload))));
        } catch {
          bytes = toBinary(
            ui.DiagnosticsRollupSchema,
            create(ui.DiagnosticsRollupSchema, { schemaVersion: 1, incomplete: true }),
          );
        }

        const saved =
          yield* sql`INSERT INTO diagnostics_rollups(owner_user_id,computer_id,resolution,bucket_start,payload,compacted)
        SELECT ${owner},${computer},3600,${hour},${bytes},true WHERE
          (SELECT count(*) FROM diagnostics_rollups WHERE owner_user_id=${owner} AND computer_id=${computer} AND resolution=3600)<720
          OR EXISTS(SELECT 1 FROM diagnostics_rollups WHERE owner_user_id=${owner} AND computer_id=${computer}
            AND resolution=3600 AND bucket_start=${hour})
        ON CONFLICT(owner_user_id,computer_id,resolution,bucket_start) DO UPDATE SET payload=EXCLUDED.payload RETURNING bucket_start`;

        if (saved.length)
          touched += (yield* sql`UPDATE diagnostics_rollups SET compacted=true
        WHERE owner_user_id=${owner} AND computer_id=${computer} AND resolution=60
        AND bucket_start>=${hour} AND bucket_start<${until} RETURNING bucket_start`).length;
      }
    }

    touched +=
      (yield* sql`DELETE FROM diagnostics_rollups WHERE (owner_user_id,computer_id,resolution,bucket_start) IN (
    SELECT owner_user_id,computer_id,resolution,bucket_start FROM diagnostics_rollups
    WHERE owner_user_id=${owner} AND resolution=60 AND compacted AND bucket_start<${secondsFromNow(sql, -7200)}
    ORDER BY bucket_start LIMIT 131 ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}) RETURNING bucket_start`).length;

    return touched;
  });
