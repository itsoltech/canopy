import { withSqliteReadOffload } from "@canopy/db/sqlite-client";
import { runDatabase } from "../database-runner.ts";
import { isSqlite, rowLock } from "../store/storage-sql.ts";
import { saveDiagnostics } from "./save.ts";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { DiagnosticsDatabaseRuntime } from "./ports.ts";
import { decodeRollup, encodeRollup, MAX_PAYLOAD, replaceProcesses, mergeWatermarks } from "./rollup.ts";
import { downsampleWrite, type RollupRow } from "./downsample.ts";
import { queryFamily, queryRpc } from "./query-context.ts";
import { pendingState } from "./pending.ts";

export type StoredMinute = { at: number; processes: ui.DiagnosticsProcess[] };

export type EncodedMinute = { at: number; payload: Uint8Array };

export class DiagnosticsStore {
  constructor(
    readonly runtime: DiagnosticsDatabaseRuntime,
    readonly owner: string,
    readonly computer: string,
  ) {}

  query<A extends object>(
    text: string,
    params: readonly (string | number | Uint8Array | Date | boolean)[] = [],
    budgetMs?: number,
  ) {
    return runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const query = sql.unsafe<A>(text, params).pipe(queryFamily("diagnostics.history"));

        return yield* budgetMs ? query.pipe(withSqliteReadOffload(budgetMs)) : query;
      }).pipe(queryRpc),
    );
  }

  async state() {
    const rows = await this.query<{ payload: Uint8Array }>(
      "SELECT payload FROM diagnostics_state WHERE owner_user_id=$1 AND computer_id=$2",
      [this.owner, this.computer],
    );

    if (!rows[0]) return;

    const state = fromBinary(ui.DiagnosticsStateSchema, rows[0].payload);

    const peers = await this.query<{ computer_id: string; payload: Uint8Array; invalidated_at: Date | null }>(
      "SELECT computer_id,payload,invalidated_at FROM diagnostics_peer_cache WHERE owner_user_id=$1 ORDER BY coalesce(invalidated_at,received_at) DESC LIMIT 32",
      [this.owner],
    );

    state.peerOverviews = peers.map((peer) =>
      peer.invalidated_at
        ? create(ui.ComputerDiagnosticsSchema, { computerId: peer.computer_id, status: "not_permitted" })
        : fromBinary(ui.ComputerDiagnosticsSchema, peer.payload),
    );

    return state;
  }

  async *history(since: number, until = Date.now()) {
    let after = since - 1;

    while (true) {
      const rows = await this.query<{ bucket_start: Date | string; payload: Uint8Array }>(
        `SELECT bucket_start,payload FROM diagnostics_rollups WHERE owner_user_id=$1 AND computer_id=$2
         AND resolution=60 AND bucket_start>$3 AND bucket_start<=$4
         ORDER BY bucket_start LIMIT 8`,
        [this.owner, this.computer, new Date(after), new Date(until)],
        5_000,
      );

      for (const row of rows) {
        after = new Date(row.bucket_start).getTime();
        yield { at: after, rollup: decodeRollup(row.payload) };
      }

      if (rows.length < 8) return;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  /** State, dedupe watermarks and all queued minutes commit in one transaction under the home lock. */
  write(minutes: (StoredMinute | EncodedMinute)[], state: ui.DiagnosticsState) {
    const { owner, computer } = this;

    return runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql.withTransaction(
          Effect.gen(function* () {
            if (!isSqlite(sql)) {
              yield* sql`SET LOCAL lock_timeout='100ms'`;
              yield* sql`SET LOCAL statement_timeout='1000ms'`;
            }

            const locked = yield* sql<{ payload: Uint8Array }>`SELECT payload FROM diagnostics_state
          WHERE owner_user_id=${owner} AND computer_id=${computer} ${rowLock(sql)}`;

            const previous = locked[0] ? fromBinary(ui.DiagnosticsStateSchema, locked[0].payload) : undefined;

            const submitted = pendingState(
              minutes.filter((minute): minute is EncodedMinute => "payload" in minute),
              create(ui.DiagnosticsStateSchema, state),
            );

            const payloads: Uint8Array[] = [];
            let additions = 0;

            for (const minute of minutes) {
              const existing = yield* sql<{ payload: Uint8Array }>`SELECT payload FROM diagnostics_rollups
            WHERE owner_user_id=${owner} AND computer_id=${computer} AND resolution=60
              AND bucket_start=${new Date(minute.at)}`;

              const old = existing[0] ? decodeRollup(existing[0].payload) : undefined;

              const incoming =
                "payload" in minute ? decodeRollup(minute.payload) : { processes: minute.processes, incomplete: false };

              payloads.push(
                encodeRollup(
                  replaceProcesses(old?.processes ?? [], incoming.processes),
                  Boolean(old?.incomplete || incoming.incomplete),
                ),
              );

              if (!existing.length) additions++;
            }

            const next = create(ui.DiagnosticsStateSchema, {
              ...submitted,
              persistedThroughMs:
                previous && previous.persistedThroughMs > submitted.persistedThroughMs
                  ? previous.persistedThroughMs
                  : submitted.persistedThroughMs,
              watermarks: mergeWatermarks(previous?.watermarks ?? [], submitted.watermarks),
            });

            const bytes = toBinary(
              ui.DiagnosticsStateSchema,
              create(ui.DiagnosticsStateSchema, { ...next, peerOverviews: [] }),
            );

            const peers = state.peerOverviews
              .slice(0, 32)
              .filter((peer) => toBinary(ui.ComputerDiagnosticsSchema, peer).length <= 16384);

            if (bytes.length > MAX_PAYLOAD) throw new Error("Diagnostics state budget exceeded");

            const quota = yield* sql<{ count: string }>`SELECT CAST(count(*) AS text) AS count FROM diagnostics_rollups
          WHERE owner_user_id=${owner} AND computer_id=${computer} AND resolution=60`;

            if (Number(quota[0]?.count ?? 0) + additions > 180) throw new Error("Diagnostics retention quota reached");

            const rows: RollupRow[] = minutes.map((minute, index) => ({
              owner_user_id: owner,
              computer_id: computer,
              resolution: 60,
              bucket_start: new Date(minute.at),
              payload: payloads[index]!,
              compacted: false,
            }));

            const hours = yield* downsampleWrite(sql, rows, Date.now());
            rows.push(...hours);

            const [first, ...rest] = rows;

            if (!first) return next;
            yield* saveDiagnostics(
              sql,
              owner,
              computer,
              [first, ...rest],
              hours,
              minutes,
              peers,
              bytes,
              next.persistedThroughMs,
            );

            return next;
          }),
        );
      }).pipe(queryFamily("diagnostics.write")),
    );
  }

  async initialize(state: ui.DiagnosticsState) {
    await this.query(
      "INSERT INTO diagnostics_state(owner_user_id,computer_id,payload) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
      [
        this.owner,
        this.computer,
        toBinary(ui.DiagnosticsStateSchema, create(ui.DiagnosticsStateSchema, { ...state, peerOverviews: [] })),
      ],
    );
  }

  reset(state: ui.DiagnosticsState, action: string, processId: string) {
    const { owner, computer } = this;

    return runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            if (!isSqlite(sql)) {
              yield* sql`SET LOCAL lock_timeout='100ms'`;
              yield* sql`SET LOCAL statement_timeout='5s'`;
            }

            yield* sql`SELECT payload FROM diagnostics_state WHERE owner_user_id=${owner} AND computer_id=${computer} ${rowLock(sql)}`;

            // Stream a small page instead of retaining up to 900 encoded rollups during reset.
            const sqlite = isSqlite(sql);

            if (!sqlite)
              yield* sql`DECLARE diagnostics_reset NO SCROLL CURSOR FOR
              SELECT resolution,bucket_start,payload FROM diagnostics_rollups
              WHERE owner_user_id=${owner} AND computer_id=${computer} ORDER BY resolution,bucket_start LIMIT 901`;
            let seen = 0;

            type Row = { resolution: number; bucket_start: Date | string; payload: Uint8Array };

            let last: Row | undefined;

            for (;;) {
              const rows: readonly Row[] = sqlite
                ? yield* sql<Row>`SELECT resolution,bucket_start,payload FROM diagnostics_rollups
                    WHERE owner_user_id=${owner} AND computer_id=${computer}
                      ${last ? sql`AND (resolution,bucket_start)>(${last.resolution},${last.bucket_start})` : sql``}
                    ORDER BY resolution,bucket_start LIMIT 8`
                : yield* sql<Row>`FETCH FORWARD 8 FROM diagnostics_reset`;

              last = rows.at(-1);

              if (!rows.length) break;
              seen += rows.length;

              if (seen > 900) throw new Error("Diagnostics reset history exceeds retention limit");

              for (const row of rows) {
                const rollup = decodeRollup(row.payload);
                const processes = rollup.processes.filter((process) => process.processId !== processId);

                if (processes.length === rollup.processes.length) continue;

                if (processes.length)
                  yield* sql`UPDATE diagnostics_rollups SET payload=${encodeRollup(processes, rollup.incomplete)}
            WHERE owner_user_id=${owner} AND computer_id=${computer} AND resolution=${row.resolution} AND bucket_start=${row.bucket_start}`;
                else
                  yield* sql`DELETE FROM diagnostics_rollups WHERE owner_user_id=${owner} AND computer_id=${computer}
            AND resolution=${row.resolution} AND bucket_start=${row.bucket_start}`;
              }
            }

            if (!sqlite) yield* sql`CLOSE diagnostics_reset`;

            yield* sql`INSERT INTO diagnostics_state(owner_user_id,computer_id,payload) VALUES(${owner},${computer},${toBinary(ui.DiagnosticsStateSchema, state)})
          ON CONFLICT(owner_user_id,computer_id) DO UPDATE SET payload=EXCLUDED.payload,persisted_through=NULL`;
            yield* sql`INSERT INTO audit_log(id,actor_user_id,action,target_type,details) VALUES(${crypto.randomUUID()},${owner},
          'diagnostics.reset','computer',${JSON.stringify({ action, computer, process: processId })})`;
          }),
        );
      }).pipe(queryFamily("diagnostics.write")),
    );
  }
}
